"""GigaAM-v4 CTC ASR на ONNX Runtime, без torch.

Модель — GigaAM-v4 (ru-en), экспорт `v4_ctc` пакета gigaam (salute-developers/
GigaAM): один полноконтекстный граф с двумя CTC-головами — `e2e` (регистр,
пунктуация, цифры) и `raw` (строчные без знаков). Граф отдаёт не
лог-вероятности, а готовые метки argmax обеих голов: head_outputs
[heads, batch, T], blank = len(vocab). В транскрипт идёт голова e2e.

Тайминги — порт vendor/GigaAM/gigaam/timestamps_utils.py (frames_to_words):
keep-маска по blank/повторам с сохранением индексов фреймов, слова собираются
по границам токена-пробела (vocab[0] == " "), word.start = frames[0] * shift,
word.end = (frames[-1] + 1) * shift, где shift = длительность сегмента /
enc_len. Кодировщик GigaAM выдаёт ~25 CTC-фреймов в секунду (16 кГц / hop 160 /
субдискретизация 4).

Файловый конвейер: stdlib wave (16-бит PCM mono 16 кГц) -> Silero VAD по
512-сэмпловым чанкам -> сегменты (длиннее 24 с режутся по внутренним паузам)
-> mel -> session.run -> метки e2e -> таймированные слова. Слово e2e-головы
приходит со знаками и регистром («Приветствую,»): контракту Word это отвечает
парой w (слово строчными, без крайних знаков) и p (токен как выдала модель).
"""

from __future__ import annotations

import json
import wave
from pathlib import Path

import numpy as np
import onnxruntime as ort

from . import Transcript, Word
from .mel import LogMelExtractor
from .vad import CHUNK, SAMPLE_RATE, SileroVAD, split_long_segments, speech_segments
from .text import split_token

# имена файлов в каталоге моделей (экспорт — python/export_gigaam_v4.py плагина)
CONFIG_FILE = "runtime_config_v4.json"
MODEL_FILE = "v4_ctc_encoder.onnx"
ASR_ID = "gigaam-v4-e2e"
HEAD = "e2e"  # голова, идущая в транскрипт
ONNX_DIRS = {"dml": "onnx_fp16", "cpu": "onnx"}  # fp16-сессия для DML, fp32 для CPU


def read_wav16k(path: str | Path) -> np.ndarray:
    """16-битный PCM mono 16 кГц wav -> float32 [-1, 1] (stdlib wave)."""
    with wave.open(str(path), "rb") as w:
        nch, width, rate = w.getnchannels(), w.getsampwidth(), w.getframerate()
        if (nch, width, rate) != (1, 2, SAMPLE_RATE):
            raise ValueError(
                f"ожидался wav 16 кГц mono 16-бит PCM, получено: "
                f"{rate} Гц, {nch} кан., {width * 8} бит ({path})"
            )
        raw = w.readframes(w.getnframes())
    return np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0


def ctc_collapse(
    labels: np.ndarray, enc_len: int, blank_id: int
) -> tuple[list[int], list[int]]:
    """CTC-коллапс готовых меток: убрать blank и повторы, сохранив фреймы.

    labels — [T] метки argmax, enc_len — валидные фреймы. Возвращает
    (token_ids, token_frames) — второй шаг CTCGreedyDecoding.decode для
    батча из одного сегмента (первый, argmax, делает сам граф).
    """
    lab = np.asarray(labels)[:enc_len]
    if lab.size == 0:
        return [], []
    keep = lab != blank_id
    keep[1:] &= lab[1:] != lab[:-1]
    frames = np.nonzero(keep)[0]
    return lab[keep].tolist(), frames.tolist()


def frames_to_words(
    vocab: list[str],
    token_ids: list[int],
    token_frames: list[int],
    frame_shift: float,
    offset: float = 0.0,
) -> list[Word]:
    """Таймированные слова из токенов и фреймов эмиссии (порт
    timestamps_utils.frames_to_words): слово заканчивается на токене-пробеле
    (vocab[0] == " " для GigaAM; sentencepiece-префикс '▁' тоже поддержан).
    offset — начало сегмента в исходной шкале, с."""
    words: list[Word] = []
    chars: list[str] = []
    frs: list[int] = []

    def commit() -> None:
        if not chars:
            return
        text = "".join(chars).strip()
        start = offset + frs[0] * frame_shift
        end = offset + (frs[-1] + 1) * frame_shift
        chars.clear()
        frs.clear()
        if text:
            words.append(Word(w=text, s=start, e=end))

    for token_id, frame in zip(token_ids, token_frames):
        char = vocab[token_id]
        if char.startswith("▁"):
            commit()
            char = char[1:]
        elif char == " ":
            commit()
            continue
        chars.append(char)
        frs.append(frame)
    commit()
    return words


def split_formatted(words: list[Word]) -> list[Word]:
    """Слова e2e-головы -> Word(w, p); правило то же, что в apply_polish.

    w — ядро токена строчными (без крайних знаков), p — токен как выдала
    модель, если он отличается от w. Токен целиком из знаков (тире, «…)
    прикрепляется к предыдущему слову, в начале сегмента — к следующему.
    """
    out: list[Word] = []
    lead: list[str] = []  # знаки до первого слова сегмента
    for word in words:
        _, core, _ = split_token(word.w)
        if not core:
            if out:
                prev = out[-1]
                prev.p = f"{prev.p if prev.p is not None else prev.w} {word.w}"
            else:
                lead.append(word.w)
            continue
        display = " ".join([*lead, word.w])
        lead = []
        w = core.lower()
        out.append(Word(w, word.s, word.e, display if display != w else None))
    if lead and out:  # знаки после последнего слова
        prev = out[-1]
        prev.p = f"{prev.p if prev.p is not None else prev.w} {' '.join(lead)}"
    return out


def _resolve_provider(provider: str) -> str:
    """'auto' -> DML, если доступен, иначе CPU."""
    if provider != "auto":
        return provider
    available = ort.get_available_providers()
    return "dml" if "DmlExecutionProvider" in available else "cpu"


def _check_frontend(cfg: dict, cfg_path: Path) -> None:
    """Мел-фронтенд конфига должен быть тем, что умеет считать mel.py
    (htk-мел без нормы, 0..sr/2, center=False); иначе — явный отказ, а не
    распознавание на чужих фичах."""
    expected = {
        "mel_scale": "htk", "mel_norm": None, "center": False,
        "lowfreq": 0, "highfreq": cfg["sample_rate"] // 2,
    }
    for key, want in expected.items():
        got = cfg.get(key, want)
        if got != want:
            raise ValueError(
                f"{cfg_path}: мел-фронтенд {key}={got!r} не поддерживается "
                f"mel.py (ожидалось {want!r})"
            )


def _load_session(onnx_path: Path, provider: str) -> ort.InferenceSession:
    opts = ort.SessionOptions()
    opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    opts.log_severity_level = 3
    if provider == "dml":
        providers = ["DmlExecutionProvider", "CPUExecutionProvider"]
    else:
        providers = ["CPUExecutionProvider"]
        opts.intra_op_num_threads = 8
    return ort.InferenceSession(str(onnx_path), sess_options=opts, providers=providers)


class GigaAmTranscriber:
    """Распознавание 16 кГц mono wav моделью GigaAM-v4 через ONNX Runtime."""

    def __init__(self, models_dir: str | Path, provider: str = "auto"):
        if provider not in ("auto", "dml", "cpu"):
            raise ValueError(f"неизвестный провайдер: {provider!r} (auto | dml | cpu)")
        models_dir = Path(models_dir)
        cfg_path = models_dir / CONFIG_FILE
        cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
        _check_frontend(cfg, cfg_path)
        self.head_index = list(cfg["heads"]).index(HEAD)  # порядок = как в head_outputs
        self.vocab: list[str] = list(cfg["vocab"][HEAD])  # vocab[0] == " "
        self.blank_id = len(self.vocab)
        self.sample_rate = cfg["sample_rate"]
        self.extractor = LogMelExtractor(
            cfg["sample_rate"], cfg["n_mels"], cfg["hop_length"],
            cfg["win_length"], cfg["n_fft"], cfg["center"],
        )
        self.provider = _resolve_provider(provider)
        onnx_path = models_dir / ONNX_DIRS[self.provider] / MODEL_FILE
        self.session = _load_session(onnx_path, self.provider)
        self.input_names = [i.name for i in self.session.get_inputs()]
        output_names = [o.name for o in self.session.get_outputs()]
        # DualASRExport: ["encoded_len", "head_outputs"] — ищем по имени
        self.out_len = output_names.index("encoded_len") if "encoded_len" in output_names else 0
        self.out_heads = (output_names.index("head_outputs")
                          if "head_outputs" in output_names else 1)
        dtype = self.session.get_inputs()[0].type
        self.np_dtype = np.float16 if dtype == "tensor(float16)" else np.float32
        self.vad = SileroVAD(models_dir / "silero_vad.onnx")
        self.asr = f"{ASR_ID}-{self.provider}"  # напр. "gigaam-v4-e2e-dml"

    # -- публичный контракт --------------------------------------------------

    def transcribe(self, wav16k: str | Path) -> Transcript:
        pcm = read_wav16k(wav16k)
        duration = len(pcm) / float(self.sample_rate)
        result = Transcript(lang="ru", asr=self.asr, duration=duration)
        if len(pcm) == 0:
            return result
        probs = self._vad_probs(pcm)
        segments = split_long_segments(speech_segments(probs), probs)
        words: list[Word] = []
        for s, e in segments:
            e = min(e, len(pcm))  # хвост последнего чанка мог быть дополнен нулями
            if e - s < self.extractor.win:  # короче одного окна mel
                continue
            words.extend(self._transcribe_segment(pcm[s:e], s / self.sample_rate))
        result.words = words
        return result

    # -- внутренние шаги -----------------------------------------------------

    def _vad_probs(self, pcm: np.ndarray) -> np.ndarray:
        """Вероятности речи для каждого 512-сэмплового чанка (хвост
        дополняется нулями до полного чанка)."""
        self.vad.reset()
        n_chunks = (len(pcm) + CHUNK - 1) // CHUNK
        padded = np.pad(pcm, (0, n_chunks * CHUNK - len(pcm)))
        return np.array(
            [self.vad.prob(padded[i * CHUNK:(i + 1) * CHUNK]) for i in range(n_chunks)],
            dtype=np.float64,
        )

    def _transcribe_segment(self, seg: np.ndarray, offset: float) -> list[Word]:
        feats = self.extractor(seg).astype(self.np_dtype)
        n_frames = feats.shape[-1]
        feeds = {
            self.input_names[0]: feats,
            self.input_names[1]: np.array([n_frames], dtype=np.int64),
        }
        outputs = self.session.run(None, feeds)
        enc_len = int(outputs[self.out_len][0])
        if enc_len <= 0:
            return []
        labels = outputs[self.out_heads][self.head_index, 0]
        tokens, frames = ctc_collapse(labels, enc_len, self.blank_id)
        if not tokens:
            return []
        frame_shift = (len(seg) / self.sample_rate) / enc_len
        return split_formatted(
            frames_to_words(self.vocab, tokens, frames, frame_shift, offset=offset)
        )

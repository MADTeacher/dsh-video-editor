"""Silero VAD v5 на ONNX Runtime и офлайн-сегментация речи по чанкам 512 сэмплов.

SileroVAD перенесён из madvoice/app/vad.py без изменений. Сегментация —
офлайн-эквивалент стейт-машины madvoice/app/recorder.py (пороги как в
madvoice/app/config.py): старт речи — START_RUN чанков подряд не ниже
THRESHOLD_START, внутри сегмента речь живёт при THRESHOLD_ACTIVITY и выше,
CLOSE_SILENCE_MS тишины закрывают сегмент; перед стартом берётся
PREROLL_MS аудио, после последнего речевого чанка — TAIL_MS.

Сегменты длиннее MAX_SEGMENT_S (модель GigaAM держит до 25 с) режутся по
внутренним паузам: кандидат на разрез — центр паузы, ближайшей к середине
переразмеренного сегмента; если пауз нет, режем ровно пополам.
"""

from __future__ import annotations

import math
from pathlib import Path

import numpy as np
import onnxruntime as ort

SAMPLE_RATE = 16000  # Silero v5 и GigaAM работают на 16 кГц
CHUNK = 512          # сэмплов на чанк VAD = 32 мс

THRESHOLD_START = 0.50     # порог старта речи
START_RUN = 3              # столько чанков подряд (~100 мс)
THRESHOLD_ACTIVITY = 0.35  # порог активной речи внутри сегмента
CLOSE_SILENCE_MS = 500     # пауза, закрывающая сегмент
PREROLL_MS = 300           # аудио перед началом речи
TAIL_MS = 200              # аудио после последнего речевого чанка
MAX_SEGMENT_S = 24.0       # предел модели 25 с — режем с запасом

_CHUNKS_PER_MS = SAMPLE_RATE / CHUNK / 1000.0  # 0.03125 чанка/мс
# как в madvoice: preroll/tail усекаются int(), закрытие — счётчик до ceil()
PREROLL_CHUNKS = max(1, int(PREROLL_MS * _CHUNKS_PER_MS))    # 9
TAIL_CHUNKS = max(0, int(TAIL_MS * _CHUNKS_PER_MS))          # 6
CLOSE_CHUNKS = math.ceil(CLOSE_SILENCE_MS * _CHUNKS_PER_MS)  # 16


class SileroVAD:
    """Скопировано из madvoice/app/vad.py (CPU, ~1 мс на чанк)."""

    def __init__(self, model_path: str | Path):
        opts = ort.SessionOptions()
        opts.inter_op_num_threads = 1
        opts.intra_op_num_threads = 1
        opts.log_severity_level = 3
        self.session = ort.InferenceSession(
            str(model_path), sess_options=opts,
            providers=["CPUExecutionProvider"],
        )
        self._in_names = [i.name for i in self.session.get_inputs()]
        self._out_names = [o.name for o in self.session.get_outputs()]
        self.reset()

    def reset(self) -> None:
        self._state = np.zeros((2, 1, 128), dtype=np.float32)

    def prob(self, chunk: np.ndarray, sample_rate: int = 16000) -> float:
        """chunk: float32 [N] (N = 256/512/768/1024 для 16 кГц)."""
        feeds = {
            self._in_names[0]: chunk[None, ...].astype(np.float32),
            self._in_names[1]: self._state,
            self._in_names[2]: np.array(sample_rate, dtype=np.int64),
        }
        out, self._state = self.session.run(self._out_names, feeds)
        return float(out[0][0])


def _find_onset(probs: np.ndarray, begin: int) -> int | None:
    """Индекс первого чанка серии из START_RUN подряд не ниже THRESHOLD_START."""
    run = 0
    for j in range(begin, len(probs)):
        run = run + 1 if probs[j] >= THRESHOLD_START else 0
        if run >= START_RUN:
            return j - START_RUN + 1
    return None


def speech_segments(probs) -> list[tuple[int, int]]:
    """Границы речи в сэмплах по массиву вероятностей VAD (чанк = CHUNK).

    probs[i] — вероятность речи для i-го 512-сэмплового чанка. Возвращает
    список (start, end) в сэмплах от начала файла; сегменты не пересекаются
    и идут по возрастанию. end последнего сегмента может превышать реальную
    длину файла, если она не кратна CHUNK, — вызывающий обязан усечь.
    """
    probs = np.asarray(probs, dtype=np.float64)
    n = len(probs)
    segments: list[tuple[int, int]] = []
    pos = 0
    while True:
        onset = _find_onset(probs, pos)
        if onset is None:
            break
        last_speech = onset + START_RUN - 1  # сама стартовая серия — речь
        j = onset + START_RUN
        silence = 0
        while j < n:
            if probs[j] >= THRESHOLD_ACTIVITY:
                last_speech = j
                silence = 0
            else:
                silence += 1
                if silence >= CLOSE_CHUNKS:
                    break
            j += 1
        start_chunk = max(onset - PREROLL_CHUNKS, 0)
        end_chunk = min(last_speech + 1 + TAIL_CHUNKS, n)
        segments.append((start_chunk * CHUNK, end_chunk * CHUNK))
        pos = end_chunk
    return segments


def split_long_segments(
    segments: list[tuple[int, int]],
    probs,
    max_s: float = MAX_SEGMENT_S,
) -> list[tuple[int, int]]:
    """Режет сегменты длиннее max_s по внутренним паузам (иначе пополам)."""
    probs = np.asarray(probs, dtype=np.float64)
    max_samples = int(max_s * SAMPLE_RATE)
    result: list[tuple[int, int]] = []
    stack = list(segments)
    while stack:
        a, b = stack.pop()
        if b - a <= max_samples:
            result.append((a, b))
            continue
        cut = _internal_pause_cut(a, b, probs)
        if cut is None or not (a < cut < b):
            cut = (a + b) // 2 // CHUNK * CHUNK
            cut = min(max(cut, a + 1), b - 1)
        stack.append((a, cut))
        stack.append((cut, b))
    result.sort()
    return result


def _internal_pause_cut(a: int, b: int, probs: np.ndarray) -> int | None:
    """Центр внутренней паузы (тишина с речью по обе стороны), ближайшей
    к середине [a, b); в сэмплах. None, если внутренних пауз нет."""
    ca = -(-a // CHUNK)  # первый чанк, целиком лежащий в [a, b)
    cb = b // CHUNK      # за последним таким чанком
    if cb - ca < 3:
        return None
    target = (a + b) // 2
    best_cut: int | None = None
    best_dist: int | None = None
    run_start: int | None = None
    for j in range(ca, cb):
        if probs[j] < THRESHOLD_ACTIVITY:
            if run_start is None:
                run_start = j
            continue
        if run_start is not None:
            # пауза [run_start, j): слева должна быть речь внутри сегмента
            if bool((probs[ca:run_start] >= THRESHOLD_ACTIVITY).any()):
                cut = (run_start + j) // 2 * CHUNK
                dist = abs(cut - target)
                if best_dist is None or dist < best_dist:
                    best_dist, best_cut = dist, cut
            run_start = None
        # хвостовая пауза без речи справа не рассматривается
    return best_cut

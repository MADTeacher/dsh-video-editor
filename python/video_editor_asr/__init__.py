"""Общие типы ASR и диспетчер бэкендов.

Типы живут здесь (а не в модулях бэкендов), чтобы параллельные задачи и остальные
модули пакета импортировали стабильный контракт. Бэкенды подключаются лениво —
импорт video_edit.asr не тянет ни onnxruntime, ни faster_whisper.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path


@dataclass(slots=True)
class Word:
    """Слово транскрипта: текст, начало и конец в секундах исходной шкалы.

    w — само слово строчными, без крайних знаков (меняться не может);
    p — отображаемая форма со знаками препинания и регистром: приходит из
    ASR (голова e2e GigaAM-v4) или полировки (transcript.apply_polish).
    """

    w: str
    s: float
    e: float
    p: str | None = None


@dataclass(slots=True)
class Transcript:
    words: list[Word] = field(default_factory=list)
    lang: str = "ru"
    asr: str = ""          # идентификатор бэкенда/модели, напр. "gigaam-v4-e2e-dml"
    duration: float = 0.0  # длительность источника, с


@dataclass(slots=True)
class Cut:
    """Рез: интервал [s, e) исходной шкалы, подлежащий удалению, с причиной."""

    s: float
    e: float
    why: str = ""


def transcribe(
    wav16k: str | Path,
    backend: str = "gigaam",
    *,
    models_dir: str | Path | None = None,
    provider: str = "auto",
    model_size: str = "medium",
    language: str | None = None,
) -> Transcript:
    """Распознать 16 кГц mono wav выбранным бэкендом (ленивый импорт)."""
    if backend == "gigaam":
        from .gigaam import GigaAmTranscriber

        if models_dir is None:
            # ../madvoice/models — соседний чекаут рядом с video-editor
            models_dir = Path(__file__).resolve().parents[3] / "madvoice" / "models"
        t = GigaAmTranscriber(models_dir, provider=provider)
        return t.transcribe(wav16k)
    if backend == "whisper":
        from .whisper_ft import WhisperFTTranscriber

        t = WhisperFTTranscriber(model_size=model_size, language=language)
        return t.transcribe(wav16k)
    raise ValueError(f"неизвестный ASR-бэкенд: {backend!r} (gigaam | whisper)")

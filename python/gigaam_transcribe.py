"""Transcribe a 16 kHz mono PCM WAV with GigaAM-v4 ONNX models from madvoice.

The plugin contains its own ASR adapter and mel/VAD frontend; only model
weights and the Python runtime (numpy + onnxruntime) come from the configured
madvoice checkout. Output is one JSON object on stdout.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from video_editor_asr.gigaam import MODEL_FILE, ONNX_DIRS, GigaAmTranscriber  # noqa: E402


def models_ready(models_dir: Path) -> tuple[bool, str]:
    if not models_dir.is_dir():
        return False, f"каталог моделей madvoice не найден: {models_dir}"
    missing = []
    for required in (models_dir / "runtime_config_v4.json", models_dir / "silero_vad.onnx"):
        if not required.is_file():
            missing.append(str(required))
    if not any((models_dir / sub / MODEL_FILE).is_file() for sub in ONNX_DIRS.values()):
        missing.append(str(models_dir / "onnx" / MODEL_FILE))
    return (not missing, "; ".join(missing))


def main() -> int:
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except AttributeError:
        pass
    parser = argparse.ArgumentParser()
    parser.add_argument("--wav", required=True)
    parser.add_argument("--models", required=True)
    parser.add_argument("--provider", default="auto", choices=("auto", "dml", "cpu"))
    args = parser.parse_args()
    models_dir = Path(args.models)
    ready, detail = models_ready(models_dir)
    if not ready:
        print(json.dumps({"ok": False, "error": detail}, ensure_ascii=False))
        return 2
    try:
        transcriber = GigaAmTranscriber(models_dir, provider=args.provider)
        transcript = transcriber.transcribe(args.wav)
    except Exception as error:  # noqa: BLE001 - one JSON error line for the Host
        print(json.dumps({"ok": False, "error": f"{type(error).__name__}: {error}"}, ensure_ascii=False))
        return 3
    words = [
        {"w": word.w, "s": round(word.s, 3), "e": round(word.e, 3), **({"p": word.p} if word.p is not None else {})}
        for word in transcript.words
    ]
    print(json.dumps({
        "ok": True,
        "lang": transcript.lang,
        "asr": transcript.asr,
        "duration": transcript.duration,
        "words": words,
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

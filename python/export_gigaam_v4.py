"""One-time self-contained export of GigaAM-v4 ONNX models for the video editor.

Downloads the official GigaAM-v4 checkpoint through the public `gigaam`
package (source checkout supplied via --gigaam-src) and silero-vad from
Hugging Face, then exports a torch-free runtime:

    <models>/onnx/v4_ctc_encoder.onnx        fp32 graph for CPU
    <models>/onnx_fp16/v4_ctc_encoder.onnx   optional fp16 graph for DirectML
    <models>/runtime_config_v4.json         mel parameters + both head vocabs
    <models>/silero_vad.onnx                VAD

Adapted from the MIT-licensed madvoice export script; the video editor now
owns this step so a new machine needs only public downloads, not a checkout.
The script prints one JSON line as its final stdout line.
"""

from __future__ import annotations

import argparse
import json
import sys
import urllib.request
from pathlib import Path

SILERO_VAD_URL = "https://huggingface.co/onnx-community/silero-vad/resolve/main/onnx/model.onnx"
MODEL_NAME = "v4_ctc"
ONNX_NAME = f"{MODEL_NAME}_encoder.onnx"
MIN_FP32_BYTES = 800_000_000
MIN_FP16_BYTES = 400_000_000
MIN_VAD_BYTES = 2_000_000


def fetch_silero_vad(models: Path) -> Path:
    dst = models / "silero_vad.onnx"
    if dst.is_file() and dst.stat().st_size >= MIN_VAD_BYTES:
        return dst
    print("downloading silero-vad ...", flush=True)
    models.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_suffix(".onnx.part")
    urllib.request.urlretrieve(SILERO_VAD_URL, tmp)
    if tmp.stat().st_size < MIN_VAD_BYTES:
        raise RuntimeError(f"silero-vad download is too small: {tmp.stat().st_size} bytes")
    tmp.replace(dst)
    return dst


def runtime_config(model) -> dict:
    """Mel parameters (FeatureExtractor defaults) + vocabularies of both heads."""
    prep = model.cfg.preprocessor
    sr = int(prep.sample_rate)
    return {
        "sample_rate": sr,
        "n_mels": int(prep.features),
        "hop_length": int(prep.get("hop_length", sr // 100)),
        "win_length": int(prep.get("win_length", sr // 40)),
        "n_fft": int(prep.get("n_fft", sr // 40)),
        "center": bool(prep.get("center", True)),
        "mel_scale": prep.get("mel_scale", "htk"),
        "mel_norm": prep.get("mel_norm", None),
        "lowfreq": prep.get("lowfreq", 0),
        "highfreq": prep.get("highfreq", None),
        "heads": [name for name in model.heads],
        "vocab": {name: list(model.cfg.decodings[name].vocabulary) for name in model.heads},
    }


def export_fp16(src: Path, dst: Path) -> None:
    """Mixed-precision copy for DirectML: inputs stay float32, weights fp16."""
    import onnx
    from onnxruntime.transformers import float16

    print("converting fp32 -> fp16 for DirectML ...", flush=True)
    graph = float16.convert_float_to_float16(
        onnx.load(str(src)),
        keep_io_types=True,
        disable_shape_infer=True,
        force_fp16_initializers=True,
    )
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_suffix(".onnx.part")
    onnx.save(graph, str(tmp))
    tmp.replace(dst)


def main() -> int:
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except AttributeError:
        pass
    parser = argparse.ArgumentParser()
    parser.add_argument("--models", required=True)
    parser.add_argument("--cache", required=True)
    parser.add_argument("--gigaam-src", required=True)
    parser.add_argument("--fp16", action="store_true")
    args = parser.parse_args()

    models = Path(args.models)
    cache = Path(args.cache)
    models.mkdir(parents=True, exist_ok=True)
    cache.mkdir(parents=True, exist_ok=True)

    fp32 = models / "onnx" / ONNX_NAME
    fp16 = models / "onnx_fp16" / ONNX_NAME
    cfg_path = models / "runtime_config_v4.json"

    fetch_silero_vad(models)

    fp32_ok = fp32.is_file() and fp32.stat().st_size >= MIN_FP32_BYTES and cfg_path.is_file()
    if not fp32_ok:
        src = Path(args.gigaam_src).resolve()
        if not (src / "gigaam" / "__init__.py").is_file():
            raise RuntimeError(f"gigaam source not found at {src}")
        sys.path.insert(0, str(src))
        import torch  # noqa: PLC0415
        import gigaam  # noqa: PLC0415

        print("loading official GigaAM-v4 checkpoint (downloads on first run) ...", flush=True)
        model = gigaam.load_model(MODEL_NAME, fp16_encoder=False, device="cpu", download_root=str(cache))
        fp32.parent.mkdir(parents=True, exist_ok=True)
        print("exporting fp32 ONNX ...", flush=True)
        model.to_onnx(str(fp32.parent), dtype=torch.float32)
        if not fp32.is_file() or fp32.stat().st_size < MIN_FP32_BYTES:
            raise RuntimeError(f"fp32 ONNX export failed: {fp32}")
        cfg_path.write_text(json.dumps(runtime_config(model), ensure_ascii=False, indent=1), encoding="utf-8")

    if args.fp16 and not (fp16.is_file() and fp16.stat().st_size >= MIN_FP16_BYTES):
        if not fp32.is_file():
            raise RuntimeError("fp32 ONNX is required before fp16 conversion")
        export_fp16(fp32, fp16)

    result = {
        "ok": True,
        "models": str(models),
        "fp32": fp32.stat().st_size,
        "fp16": fp16.stat().st_size if fp16.is_file() else None,
    }
    print(json.dumps(result, ensure_ascii=False), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

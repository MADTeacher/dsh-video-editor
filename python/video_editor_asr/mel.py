"""Log-mel feature extraction in pure numpy, numerically compatible with the
torchaudio MelSpectrogram used by gigaam (htk mel scale, no norm, power=2,
hann periodic window, SpecScaler = log(clamp(1e-9, 1e9))).

Скопировано из madvoice/app/mel.py без численных изменений: extractor должен
давать те же фичи, что и в madvoice, чтобы переиспользовать его ONNX-модели.
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np


def _hz_to_mel(freq: float) -> float:
    return 2595.0 * np.log10(1.0 + freq / 700.0)


def _mel_to_hz(mel: np.ndarray) -> np.ndarray:
    return 700.0 * (10.0 ** (mel / 2595.0) - 1.0)


def melscale_fbanks(n_freqs: int, f_min: float, f_max: float, n_mels: int,
                    sample_rate: int) -> np.ndarray:
    mels = np.linspace(_hz_to_mel(f_min), _hz_to_mel(f_max), n_mels + 2)
    freqs_pt = _mel_to_hz(mels)
    bins = np.linspace(0, sample_rate / 2.0, n_freqs)
    fbanks = np.zeros((n_freqs, n_mels), dtype=np.float64)
    for m in range(n_mels):
        f_left, f_center, f_right = freqs_pt[m], freqs_pt[m + 1], freqs_pt[m + 2]
        up = (bins - f_left) / (f_center - f_left)
        down = (f_right - bins) / (f_right - f_center)
        fbanks[:, m] = np.maximum(0.0, np.minimum(up, down))
    return fbanks


class LogMelExtractor:
    def __init__(self, sample_rate: int, n_mels: int, hop_length: int,
                 win_length: int, n_fft: int, center: bool):
        self.sample_rate = sample_rate
        self.n_mels = n_mels
        self.hop = hop_length
        self.win = win_length
        self.n_fft = n_fft
        self.center = center
        self.window = 0.5 - 0.5 * np.cos(
            2.0 * np.pi * np.arange(win_length) / win_length
        )  # hann periodic, matches torch.hann_window(periodic=True)
        self.fbanks = melscale_fbanks(
            n_fft // 2 + 1, 0.0, sample_rate / 2.0, n_mels, sample_rate
        ).astype(np.float32)

    def num_frames(self, num_samples: int) -> int:
        if self.center:
            return num_samples // self.hop + 1
        return (num_samples - self.win) // self.hop + 1

    def __call__(self, wav: np.ndarray) -> np.ndarray:
        """wav: float32 [N] in [-1, 1] -> features float32 [1, n_mels, T]."""
        x = np.asarray(wav, dtype=np.float32)
        if self.center:  # reflect pad like torch center=True
            pad = self.n_fft // 2
            x = np.pad(x, pad, mode="reflect")
        n_frames = (len(x) - self.win) // self.hop + 1
        idx = (
            np.arange(n_frames)[:, None] * self.hop
            + np.arange(self.win)[None, :]
        )
        frames = x[idx] * self.window[None, :]
        power = np.abs(np.fft.rfft(frames, n=self.n_fft, axis=1)) ** 2
        mel = power @ self.fbanks
        mel = np.log(np.clip(mel, 1e-9, 1e9))
        return mel.T[None, ...].astype(np.float32)

    @classmethod
    def from_config_file(cls, path: str | Path) -> "LogMelExtractor":
        cfg = json.loads(Path(path).read_text(encoding="utf-8"))
        return cls(
            sample_rate=cfg["sample_rate"],
            n_mels=cfg["n_mels"],
            hop_length=cfg["hop_length"],
            win_length=cfg["win_length"],
            n_fft=cfg["n_fft"],
            center=cfg["center"],
        )

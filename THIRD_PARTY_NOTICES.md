# Сторонние компоненты и лицензии

Собственный код плагина распространяется под лицензией MIT (см. [LICENSE](./LICENSE)). В репозиторий не входят бинарники ffmpeg, Python-рантайм, пакеты и веса моделей: плагин скачивает и подготавливает их в `<dataDir>/runtime/` при первом запуске. На эти компоненты распространяются их собственные лицензии.

## Код и материалы, на которых основан репозиторий

| Компонент | Где используется | Лицензия |
|---|---|---|
| [GigaAM](https://github.com/salute-developers/GigaAM) (`salute-developers/GigaAM`, commit `323ca6982c2238f9a7dd728e769dce09e1bcb908`) | исходники и официальный checkpoint модели GigaAM-v4, экспортируемые в ONNX | MIT, Copyright (c) 2026 Giga |
| [Silero VAD](https://github.com/snakers4/silero-vad) | модель определения речи `silero_vad.onnx`, загружается с Hugging Face | MIT, Copyright (c) 2020-present Silero Team |
| `madvoice` | исторический источник MIT-кода, из которого адаптированы ASR-адаптер (`python/video_editor_asr/`) и скрипт экспорта (`python/export_gigaam_v4.py`); runtime-зависимости от репозитория нет | MIT |

## Компоненты, загружаемые при подготовке рантайма

Эти компоненты не распространяются вместе с исходным кодом плагина, а загружаются из публичных источников при первой подготовке:

| Компонент | Назначение | Лицензия / источник |
|---|---|---|
| [FFmpeg](https://ffmpeg.org/) (сборки [BtbN](https://github.com/BtbN/FFmpeg-Builds), GPL) | импорт, предпросмотр, рендер, кадры | GPL (сборка содержит GPL-компоненты); скачивается отдельным исполняемым файлом с GitHub Releases |
| [uv](https://github.com/astral-sh/uv) `0.11.26` | управление Python-окружением | MIT или Apache-2.0 |
| [CPython](https://www.python.org/) 3.12 | управляемый Python-рантайм | PSF-2.0 |
| [PyTorch](https://pytorch.org/) / torchaudio `2.10.0` (CPU) | одноразовый экспорт GigaAM-v4 в ONNX; удаляются после экспорта | BSD-3-Clause |
| [NumPy](https://numpy.org/) `2.5.3` | вычисления в ASR-сайдкаре | BSD-3-Clause |
| [ONNX Runtime](https://onnxruntime.ai/) `1.24.4` (на Windows для `dml` — `onnxruntime-directml`) | вывод ONNX-модели GigaAM-v4 и Silero VAD | MIT |
| [ONNX](https://onnx.ai/) `1.19.1` и зависимости экспорта (`hydra-core`, `omegaconf`, `soundfile`, `sentencepiece`, `tqdm` и др.) | одноразовый экспорт; удаляются после экспорта | лицензии соответствующих пакетов (преимущественно MIT/BSD/Apache-2.0) |

Точные версии закреплены в `src/host/runtime.ts` и `python/export_gigaam_v4.py`; исходники GigaAM и checkpoint загружаются с закреплённого коммита и официального загрузчика пакета `gigaam`. Если вы распространяете собранный рантайм или офлайн-архив, проверьте лицензионные обязательства входящих компонентов, в особенности GPL-сборки FFmpeg.

# Конфигурация, данные и рантайм

Плагин работает с настройками по умолчанию: все параметры необязательны. Обычно достаточно установить плагин и включить его для проекта — остальное, включая ffmpeg, Python-окружение и модели, он готовит сам.

## Параметры плагина

Пример в `cordis.patch.yml`:

```yaml
- insert:
    - id: video-editor
      name: '@madteacher/dsh-video-editor'
      config:
        dataDir: 'C:\Users\me\.dsh-video-editor'
        ffmpegPath: 'C:\tools\ffmpeg\bin\ffmpeg.exe'
        ffprobePath: 'C:\tools\ffmpeg\bin\ffprobe.exe'
        asrProvider: cpu
        pythonPath: 'C:\python312\python.exe'
        asrModelsPath: 'C:\models\gigaam-v4'
```

| Параметр | Тип | По умолчанию | Назначение |
|---|---|---|---|
| `dataDir` | строка | см. порядок ниже | каталог данных: `state.json`, проекты, загрузки, рантайм |
| `ffmpegPath` | строка | автоопределение | путь к исполняемому файлу или каталогу ffmpeg; переопределяет поиск |
| `ffprobePath` | строка | рядом с ffmpeg | путь к ffprobe; если не задан, берётся соседний с ffmpeg или ищется в `PATH` |
| `asrProvider` | `cpu` \| `auto` \| `dml` | `cpu` | провайдер ONNX Runtime для GigaAM; `auto` сейчас означает `cpu`; `dml` – только Windows и только явно |
| `pythonPath` | строка | управляемый venv | существующий Python с `numpy` и `onnxruntime` для сайдкара распознавания |
| `asrModelsPath` | строка | `<dataDir>/runtime/asr/models` | готовый каталог моделей GigaAM-v4/Silero VAD |

Если `pythonPath`/`asrModelsPath` заданы вручную, плагин доверяет этому окружению и не проверяет версии пакетов; модели проверяются только по минимальным размерам файлов. Для `dml` в каталоге моделей должен быть и fp16-экспорт (`onnx_fp16/v4_ctc_encoder.onnx`). Не задавайте эти параметры, если не уверены в совместимости: управляемый рантайм проще и воспроизводимее.

## Переменные окружения

| Переменная | Действие |
|---|---|
| `DSH_VIDEO_EDITOR_DATA_DIR` | каталог данных, если `config.dataDir` не задан |
| `DSH_VIDEO_EDITOR_FFMPEG` или `FFMPEG_PATH` | путь к ffmpeg, если `config.ffmpegPath` не задан |
| `DSH_VIDEO_EDITOR_ASR_PROVIDER` | `cpu` \| `auto` \| `dml`, если `config.asrProvider` не задан |
| `DSH_VIDEO_EDITOR_PYTHON` | Python для ASR, если `config.pythonPath` не задан |
| `DSH_VIDEO_EDITOR_ASR_MODELS` | каталог моделей, если `config.asrModelsPath` не задан |
| `DSH_VIDEO_EDITOR_AUTO_PROVISION=0` | отключает только фоновый прогрев при загрузке плагина; ленивая подготовка при первой операции остаётся |
| `DSH_PROFILE_DIR` | каталог профиля DSH; из него вычисляется путь данных по умолчанию |
| `DSH_VIDEO_EDITOR_PYTHON_DIR` | для разработки: каталог со скриптами `gigaam_transcribe.py` и `export_gigaam_v4.py` (по умолчанию `<плагин>/python`) |
| `DSH_VIDEO_EDITOR_TRANSCRIBE_SCRIPT` | для разработки: путь к конкретному скрипту сайдкара |

Приоритет: параметр конфигурации → переменная окружения → значение по умолчанию.

## Каталог данных

Порядок выбора:

1. `config.dataDir`;
2. `DSH_VIDEO_EDITOR_DATA_DIR`;
3. `$DSH_PROFILE_DIR/plugin-data/video-editor`;
4. `~/.dsh-video-editor`.

Структура:

```text
<dataDir>/
  state.json                        включённые DSH-проекты (workspaceId, path, title, enabledAt)
  editor/<workspaceId>/
    uploads/                        копии видео, загруженных из браузера
    projects/<projectId>/
      project.json                  медиатека, транскрипт, резы, настройки, рендеры
      history.json                  стек undo/redo, до 50 снимков {title, cuts, settings, style}
      audio.wav                     моно-WAV 16 кГц для распознавания
      transcript.srt                субтитры на выходном таймлайне
      subs.srt, subs.ass            файлы субтитров рендера
      renders/*.mp4                 результаты рендера
      frames/*.png                  PNG-кадры для проверки
  runtime/
    ffmpeg/                         управляемая сборка FFmpeg GPL (BtbN)
    uv/                             uv 0.11.26
    python/                         управляемый CPython 3.12
    asr/
      venv/                         numpy==2.5.3 + onnxruntime==1.24.4 (или onnxruntime-directml для dml)
      models/                       v4_ctc_encoder.onnx (fp32, опционально fp16), runtime_config_v4.json, silero_vad.onnx, .ve-models.json
    provision.log                   журнал скачивания, установки и экспорта
```

- `state.json` пишется атомарно; BOM и повреждённые записи не мешают загрузке, плагин стартует с пустым списком.
- Каталог `runtime/` общий для всех проектов одного `dataDir`; при нескольких профилях/каталогах данных рантайм скачивается в каждый отдельно.
- `runtime/` можно удалить при остановленном плагине – при следующем запуске всё подготовится заново.
- Исходные видео не изменяются: импорт по пути ссылается на файл на месте (если файл переместить или удалить, проект не сможет рендериться), загрузка из браузера создаёт копию в `uploads/`. При удалении проекта его копия в `uploads/` удаляется, исходник по пути остаётся.

## Выбор и установка ffmpeg

Порядок поиска:

1. `config.ffmpegPath` или `DSH_VIDEO_EDITOR_FFMPEG` / `FFMPEG_PATH`;
2. управляемая сборка в `<dataDir>/runtime/ffmpeg/`;
3. `PATH`;
4. WinGet (Windows).

`ffprobe` берётся из `ffprobePath`, соседнего с найденным ffmpeg файла или ищется отдельно. Если ничего не найдено и платформа поддерживает автозагрузку, `ensureFfmpeg` скачивает сборку BtbN GPL (Windows/Linux x64/arm64; URL с тегом `latest`, без закрепления по хэшу). Для macOS автозагрузки нет: нужен полный системный ffmpeg с `libx264`, AAC и `libass` в `PATH` или `ffmpegPath`. Процессы запускаются через `spawn` с массивом аргументов, без shell.

## Подготовка ASR-рантайма

На чистой машине при первом запуске (фоном при загрузке плагина или лениво при первой операции) выполняется:

1. скачивание `uv 0.11.26` из GitHub Releases;
2. создание управляемого CPython 3.12 через `uv`;
3. сборка одноразового export-окружения: `torch==2.10.0` / `torchaudio==2.10.0` (PyTorch CPU index, на macOS – без CPU index), `onnx==1.19.1`, `hydra-core`, `omegaconf`, `soundfile`, `sentencepiece`, `tqdm`, `onnxruntime>=1.23,<1.24`;
4. скачивание исходников GigaAM (GitHub archive, commit `323ca6982c2238f9a7dd728e769dce09e1bcb908`) и официального checkpoint `v4_ctc` (через загрузчик пакета `gigaam` с CDN Сбера);
5. экспорт `onnx/v4_ctc_encoder.onnx` (fp32) и при `asrProvider: dml` – `onnx_fp16/v4_ctc_encoder.onnx`, `runtime_config_v4.json`, `silero_vad.onnx` (Hugging Face, `onnx-community/silero-vad`) в `<dataDir>/runtime/asr/models/` и запись манифеста размеров `.ve-models.json`;
6. создание рабочего окружения `runtime/asr/venv/` с `numpy==2.5.3` и `onnxruntime==1.24.4` (для `dml` – `onnxruntime-directml==1.24.4`), маркер `.ve-runtime.json` с провайдером;
7. удаление временных `export-venv`, `export-cache` (checkpoint, кэши), исходников GigaAM и `uv-cache`.

После успешной подготовки остаются управляемые `ffmpeg`, `uv`, CPython, рабочий `asr/venv` и модели; интернет больше не нужен. Готовность управляемых моделей проверяется по точному совпадению размеров файлов с манифестом `.ve-models.json`; venv – по наличию интерпретатора и маркеру провайдера. Ошибки подготовки возвращаются как `E500` с путём к `<dataDir>/runtime/provision.log`.

Подготовка single-flight: параллельные операции не скачивают одно и то же дважды. Прогресс в интерфейсе показывается этапом без процентов; подробности – в журнале.

### Провайдеры ONNX Runtime

| Провайдер | Платформа | Модели | Комментарий |
|---|---|---|---|
| `cpu` (по умолчанию) | все | fp32 | работает без GPU; на длинных видео медленнее |
| `auto` | все | fp32 | сейчас равно `cpu` |
| `dml` (DirectML) | только Windows | fp32 + fp16 | опционально; ставит `onnxruntime-directml`; CUDA не поддерживается |

При смене провайдера плагин пересобирает venv (по маркеру) и при необходимости докачивает/экспортирует fp16-модель. При `dml` на неподдерживаемой платформе или без совместимого GPU распознавание вернёт ошибку.

## Сеть и источники

Сеть используется только при подготовке рантайма: GitHub Releases (`uv`, архив исходников GigaAM, FFmpeg BtbN `latest`), PyPI и PyTorch CPU index, Hugging Face (`silero-vad`), CDN Сбера (checkpoint через пакет `gigaam`). Видео, аудио, транскрипты и рендеры никуда не отправляются. Офлайн-архива и зеркала нет: без сети на чистой машине недоступны импорт/рендер без ffmpeg и распознавание речи; с системным ffmpeg без подготовленного ASR работают импорт готовых SRT и монтаж.

Целостность управляемых моделей проверяется по размерам из манифеста (не по криптографической подписи); сборка FFmpeg BtbN `latest` не закреплена по хэшу. Пользовательские переопределения путей – доверенные. Подробнее – в [SECURITY.md](../SECURITY.md).

## Диагностика

- Состояние рантайма отдаётся в `EditorState.runtime`: `ffmpeg: ready|missing`, `asr.state: not_installed|provisioning|ready|error`, `asr.provider`, `asr.stage`, `asr.error`, `asr.logFile`. Во вкладке оно показывается строкой под шапкой.
- Журнал `<dataDir>/runtime/provision.log` содержит URL, размеры и ошибки скачивания/установки/экспорта.
- Удаление `runtime/` при остановленном плагине запускает подготовку заново с нуля.
- Первая подготовка требует ~1,2–1,5 ГБ свободного места; если места или сети не хватает, текст ошибки и журнал укажут этап.

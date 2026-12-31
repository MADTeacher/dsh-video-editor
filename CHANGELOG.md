# История изменений

Формат основан на [Keep a Changelog](https://keepachangelog.com/ru/1.1.0/), версии — на [Semantic Versioning](https://semver.org/lang/ru/).

## [Unreleased]

### Документация

- README переписан как короткая точка входа для пользователей и агентов; подробности вынесены в `docs/USER_GUIDE.md`, `docs/TOOLS.md`, `docs/CONFIGURATION.md` и `docs/ARCHITECTURE.md`. `docs/UPSTREAM.md`, `AGENTS.md` и `CONTRIBUTING.md` приведены в соответствие с кодом, убраны устаревшие журналы ручных прогонов и повторяющиеся оговорки.

## [0.4.0] - 2026-12-31

### Добавлено

- Самодостаточная подготовка рантайма в `<dataDir>/runtime/`: управляемые ffmpeg/ffprobe (BtbN GPL), `uv 0.11.26`, CPython 3.12, окружение ASR (`numpy`, `onnxruntime`) и экспорт GigaAM-v4 ONNX + Silero VAD из официального checkpoint. Соседний checkout `madvoice`, его `.venv`/`models` и системный Python больше не нужны.
- Фоновый прогрев рантайма при загрузке плагина, ленивая подготовка по требованию, single-flight, журнал `runtime/provision.log` и статус `runtime` в состоянии редактора.
- Строка статуса рантайма во вкладке «Видео» с автоматическим обновлением во время подготовки.
- Опциональный провайдер `asrProvider: "dml"` для Windows (DirectML + fp16-экспорт); по умолчанию и для `auto` используется CPU.
- Тесты рантайма (`tests/runtime.test.ts`): манифест моделей, пороги размеров, приоритет управляемого ffmpeg, статусы и разрешение провайдеров без обращения к сети.

### Изменено

- Удалены настройка `madvoicePath` и переменная `DSH_VIDEO_EDITOR_MADVOICE_DIR`; добавлены необязательные переопределения `pythonPath` и `asrModelsPath`.
- `asrProvider: "auto"` теперь означает CPU; DirectML включается только явно.
- Документация и гайды агента описывают самостоятельную подготовку рантайма.

## [0.3.0] - 2026-12-31

### Добавлено

- Ручное смещение окна кадрирования `cropX`/`cropY` (−50…50) для форматов landscape, vertical и square.
- Управление видео-проектами: переименование и безопасное удаление (`video_project`, кнопки вкладки).
- История правок undo/redo до 50 шагов (`video_history`, `history.json`, Ctrl+Z / Ctrl+Shift+Z).
- Потоковый предпросмотр MSE (`/video-editor/stream`, fragmented MP4 из ffmpeg) с резервным Blob-режимом.
- Потоковая загрузка видео из браузера (`POST /video-editor/upload`, лимит 8 ГиБ).
- Многодорожечный таймлайн «Видео»/«Резы»/«Субтитры» с перетаскиванием блоков резов и `cut_update`.
- UI-команды `cut_update`, `style_set`, `undo`, `redo`, `project_rename`, `project_delete`.

## [0.2.0] - 2026-12-31

### Добавлено

- Рабочий локальный пайплайн: импорт по пути и медиатека, извлечение WAV, транскрибация GigaAM-v4 или импорт SRT/JSON/TXT, резы и предложение резов по паузам.
- Форматы `source`/`landscape`/`vertical`/`square`, черновик, субтитры `off`/`srt`/`burn`, рендер MP4 (H.264/AAC, faststart, libass), извлечение PNG-кадров.
- 10 агентных инструментов `video_*`, вкладка «Видео» с предпросмотром, транскриптом и рендером, HTTP-маршруты с Range и мост выделения.

## [0.1.0] - 2026-12-31

### Добавлено

- Каркас Cordis-плагина DeepSeek Harness: слот `conversation.view`, глобальная панель «Видео», включение по workspace, слэш-команда `/video_editor`, gate инструментов агента и мост выделения.

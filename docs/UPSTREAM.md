# Происхождение и границы переноса

## Источник идеи

Репозиторий вырос из Python-проекта `../video-editor` (агент-first видеоредактор) и его наработок в `../harness-video-editor`. Цель нового репозитория — перенести продукт в самостоятельный плагин DeepSeek Harness на TypeScript/Node: пользователь работает с видео через чат с агентом, а UI является вкладкой рядом с Chat, а не отдельным приложением и не страницей плагинов.

## Что сделано

### Платформа DSH (этап 0, сохранено)

- Отдельный репозиторий `dsh-video-editor`; Python-репозиторий `../video-editor` не изменялся.
- Cordis host-плагин, клиентский слот `conversation.view`, `webServer`-маршруты, `agent.inject`, глобальная панель «Видео» в левом меню (`sidebar.panellist` + `main`), per-workspace включение, слэш-команда `/video_editor`, мост выделения.

### Рабочий монтажный пайплайн (0.2.0)

Весь пайплайн написан на TypeScript/Node в этом репозитории, без импорта кода Python-приложений:

- `src/host/editor.ts` — `VideoEditorEngine`: импорт по пути, медиатека в `project.json`, извлечение WAV, запуск GigaAM-сайдкара, импорт транскрипта (SRT/JSON/TXT), резы и `suggestCuts`, настройки формата/черновика/субтитров, рендер ffmpeg (concat, libx264/AAC, faststart, вшивание ASS), PNG-кадры, состояние.
- `src/host/ffmpeg.ts` — поиск полного ffmpeg/ffprobe (конфиг, env, PATH, WinGet), `spawn` без shell, `probeMedia`.
- `src/host/subtitles.ts` — реплики из слов, переносы строк, SRT/ASS, стили под форматы, пересчёт слов/сегментов после резов.
- `src/host/routes.ts` — `GET /video-editor/editor`, `GET/HEAD /video-editor/media` с Range (206/416), UI-команды `import`, `cut_*`, `transcribe`, `render`.
- `src/host/tools.ts` — `video_state`, `video_guide` (6 тем), `video_selection_get`, `video_import`, `video_transcribe`, `video_transcript_import`, `video_cut`, `video_style`, `video_render`, `video_frames`.
- `src/host/guide.ts` — промпт, навык и гайды переписаны под реальный пайплайн и ограничения.
- `src/client/index.tsx` — вкладка-редактор: предпросмотр source/output через fetch→Blob URL, таймлайн исходника с резами и перемоткой, транскрипт с seek по реплике, метки, рез, «Оставить только его», отправка диапазона агенту, резы, настройки, рендер, обновление.

### GigaAM ASR

По прямому указанию пользователя из `madvoice` перенесён ASR-адаптер (Python-код) и подключены его веса и окружение:

- `python/video_editor_asr/{__init__,mel,vad,gigaam,text}.py` — перенос `madvoice/video_edit/asr` (GigaAM-v4 ONNX, мел-спектрограмма, Silero VAD, разбиение на слова) и `split_token` из `madvoice/video_edit/text.py`.
- `python/gigaam_transcribe.py` — сайдкар: `--wav`, `--models`, `--provider cpu|dml|auto`; UTF-8 JSON `{ok,lang,asr,duration,words}` в stdout.
- Фактически использованные модели: `C:\Users\MADTeacher\Documents\GitHub\madvoice\models` (`runtime_config_v4.json`, `silero_vad.onnx`, `onnx/v4_ctc_encoder.onnx` и др.); Python — `...\madvoice\.venv\Scripts\python.exe` с numpy и onnxruntime. Эти пути не копировались в репозиторий и подключаются по умолчанию или через `config.madvoicePath`/`pythonPath`.

Живая проверка: 24-секундный клип лекции → GigaAM-v4 на CPU → 32 слова, 6 реплик за ~6 с; транскрипт использован для субтитров и резов. Интеграционные тесты самого сайдкара в `npm run check` не входят (требуют модели и Python-окружение); проверяются логика субтитров/ремаппинга и пайплайн с импортом SRT.

## Границы самостоятельности

- Плагин не импортирует модули и не читает файлы из `../video-editor` и `../harness-video-editor` во время работы. Старый `../video-editor` не изменяется.
- Единственная осознанная зависимость от `../madvoice` — внешние веса моделей и Python-рантайм для GigaAM по прямому указанию пользователя; код адаптера находится в этом репозитории. При отказе от неё потребуется перенести модели/окружение в поставку плагина; сейчас это не делалось.
- ffmpeg/ffprobe — явно объявленная системная зависимость с поиском, проверкой и понятной ошибкой (`E500` с текстом, что именно не найдено).

## Проверка

- `npm.cmd run check`: typecheck, сборка host/client, 10 тестовых файлов / 49 тестов passed (включая интеграционные с реальным ffmpeg; финальный рендер покрыт тестом).
- Живой DSH Desktop 0.4.0-rc.1: импорт, GigaAM-транскрибация, UI-предпросмотр с Blob URL, таймлайн, кнопки меток/реза/«Оставить только его», доставка выделения агенту, черновики source/vertical с вшитыми субтитрами, проверка кадров. Подробности — в `AGENTS.md` и `README.md`.

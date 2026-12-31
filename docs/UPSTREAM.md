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

### Возможности 0.3.0

- `src/host/editor.ts` — ручное смещение окна кадрирования `cropX`/`cropY` (−50…50 % хода окна, `crop=W:H:(iw-W)*fx:(ih-H)*fy`, миграция старых настроек через `normalizeSettings`), `updateCut` с сортировкой резов, `renameProject`/`deleteProject` (удаляется только каталог проекта и загруженная копия в `uploads/`), история undo/redo в `history.json` (50 снимков `{title,cuts,settings,style}`, пустая история → `E409`), `uploadTarget` (безопасное имя, белый список расширений, каталог `uploads/`), `previewPlan` (ffmpeg → fragmented MP4 для MSE; H.264/AAC remux, остальное — транскодирование в H.264/AAC). `MediaInfo` дополнен `videoProfile`/`videoLevel` для строки кодека MSE.
- `src/host/routes.ts` — `GET /video-editor/stream` (ffmpeg stdout, `video/mp4`, заголовки `x-mse-mime`, `x-preview-transcode`, `x-preview-start`, убийство процесса при закрытии соединения), `POST /video-editor/upload` (потоковая запись тела в `uploads/`, лимит `MAX_UPLOAD_BYTES` = 8 ГиБ, `413`, `400` на плохое расширение, `405` на не-POST, удаление копии при ошибке импорта), UI-команды `cut_update`, `style_set`, `undo`, `redo`, `project_rename`, `project_delete`.
- `src/host/tools.ts` — 12 инструментов: добавлены `video_project` (`rename`/`delete`) и `video_history` (`undo`/`redo`); `video_cut` получил `action:"update"`, `video_style`/`video_render` — `cropX`/`cropY`.
- `src/host/guide.ts` — промпт, навык и гайды описывают кадрирование, update, undo/redo, проекты, потоковый предпросмотр, многодорожечный таймлайн, drag резов, ограничения и `E409` для пустой истории.
- `src/client/index.tsx` — потоковый MSE-предпросмотр (`MediaSource` + `SourceBuffer`, чтение `response.body.getReader()`, ограниченное окно буфера, перезапуск потока при перемотке вне буфера) с резервным Blob-предпросмотром; многодорожечный таймлайн «Видео»/«Резы»/«Субтитры» с playhead; drag резов мышью (целиком и за края) через pointer-события и `cut_update` по отпусканию; слайдеры кадрирования и кнопки «Применить кадрирование»/«Вернуть центр»; «Переименовать» (inline-ввод) и «Удалить проект» (двухшаговое подтверждение); «Отменить»/«Повторить» и Ctrl+Z / Ctrl+Shift+Z; кнопка «Загрузить файл с компьютера» и XHR-загрузка с прогрессом.
- Тесты: `tests/editor.test.ts` (кадрирование центр vs сдвиг по PNG-кадрам, `previewPlan`, undo/redo, updateCut, rename/delete), `tests/routes.test.ts` (реальный HTTP GET `/video-editor/stream` — 200, `video/mp4`, `x-mse-mime`, байты `ftyp`/`moov`/`moof`; реальный POST `/video-editor/upload` — импорт, удаление загруженной копии при удалении проекта, сохранность исходника, `400` на `.exe`), `tests/tools.test.ts` (update/undo/redo, crop style/render, rename/delete, ошибки).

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

- `npm.cmd run check`: typecheck, сборка host/client, 10 тестовых файлов / 50 тестов passed (включая интеграционные с реальным ffmpeg; финальный рендер покрыт тестом). Тесты 0.3.0: кадрирование (горизонтальный сдвиг и вертикальный `cropY` на портретном исходнике — сравнение PNG), `previewPlan`, undo/redo, `updateCut`, rename/delete, реальные HTTP-потоки `/video-editor/stream` и `/video-editor/upload` с удалением загруженной копии.
- Живой DSH Desktop 0.4.0-rc.1, 24-секундный клип: импорт, GigaAM-транскрибация, UI-предпросмотр, таймлайн, метки/рез/«Оставить только его», доставка выделения агенту, черновики source/vertical с вшитыми субтитрами, проверка кадров.
- Живой DSH Desktop, «Основы Dart» (21:43.7, 1920×1080): импорт, GigaAM-v4 на CPU — 2014 слов, `suggest` по паузам — 56 резов (outputDuration 1229.838 с), потоковый MSE-предпросмотр с seek по реплике `0:10.1`, ручное кадрирование `cropX:-35, cropY:20` (вертикальный черновик 540×960, кадр просмотрен), удаление временного проекта, финальный рендер `source/draft:false/burn` — `renders/render-mybk2gre-source-final.mp4`, 1920×1080, 1230.145 с, 325 926 753 байт, 56 резов; PNG-кадры на 2/300/700/1100/1225 с проверены. Не проверялись живым взаимодействием drag резов мышью, системный file picker загрузки и нажатия undo/redo в UI (покрыты тестами движка/HTTP/инструментов и сборкой). Подробности — в `AGENTS.md` и `README.md`.

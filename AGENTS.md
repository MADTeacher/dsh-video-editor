# AGENTS.md

Руководство для агентов, работающих с репозиторием `dsh-video-editor`.

## Что это

Самодостаточный плагин DeepSeek Harness (`@madteacher/dsh-video-editor`, версия 0.4.0): локальный агент-first видеоредактор. Агент монтирует видео инструментами `video_*` в чате, а вкладка «Видео» в `conversation.view` показывает потоковый предпросмотр, многодорожечный таймлайн исходника, транскрипт, резы, настройки рендера и результат, даёт выделять диапазоны и отправлять их агенту, перетаскивать резы, загружать файлы, управлять проектами и отменять правки. В левом меню DSH есть глобальная панель «Видео» для выбора открытого workspace и подключения редактора; включение также доступно командой `/video_editor enable`. На чистой машине плагин сам скачивает ffmpeg, Python-окружение и модели GigaAM в `<dataDir>/runtime`; соседние репозитории и системный Python не нужны.

## Текущее состояние (31.12.2026)

Рабочий локальный пайплайн, не каркас:

- импорт видео по пути (`ffprobe`, исходник не копируется) и медиатека по workspace;
- транскрибация GigaAM-v4 на ONNX Runtime CPU (сайдкар `python/gigaam_transcribe.py`) из собственного рантайма плагина `<dataDir>/runtime` и импорт `.srt`/`.json`/`.txt`; самодостаточная подготовка (ffmpeg, uv, CPython 3.12, пакеты, экспорт ONNX-моделей из официального checkpoint) с фоновым прогревом, статусом во вкладке и журналом `runtime/provision.log`;
- резы (`add`/`update`/`remove`/`clear`/`suggest`), `keepSegments`, пересчёт таймкодов слов и реплик; отмена/повтор правок (`video_history`, `history.json`, 50 шагов) для резов, настроек/кадрирования, стиля и названия проекта;
- форматы `source`/`landscape`/`vertical`/`square`, ручное смещение окна кадрирования `cropX`/`cropY` (−50…50 % доступного хода), `draft` (полкадра и пропорционально уменьшенные метрики субтитров), субтитры `off`/`srt`/`burn` через ASS;
- рендер MP4 (libx264 + AAC, faststart, concat), PNG-кадры исходника/рендера;
- переименование и удаление проектов (`video_project`, кнопки вкладки), загрузка файла из браузера потоком на диск в `uploads/` (лимит 8 ГиБ, белый список расширений);
- вкладка: импорт по пути и загрузка с компьютера (XHR с прогрессом), «Распознать речь (GigaAM)», выбор/переименование/удаление проекта, отмена/повтор (Ctrl+Z / Ctrl+Shift+Z), потоковый предпросмотр MSE (`/video-editor/stream`), резервный Blob-предпросмотр, многодорожечный таймлайн «Видео»/«Резы»/«Субтитры» с playhead и перемоткой по клику, перетаскивание блоков резов мышью (целиком и за края) с `cut_update` по отпусканию, клик по реплике, метки «Начало = t»/«Конец = t», «Вырезать диапазон», «Оставить только его», «Отправить агенту» (реальный `timeRange`), список/удаление/очистка резов, предложение по паузам, настройки, слайдеры кадрирования и рендер, «Обновить»;
- HTTP-маршруты `projects`, `ui`, `editor`, `media` (Range 206/416, защита projectId), `stream` (fragmented MP4 из stdout ffmpeg, MSE), `upload` (поток на диск).

## Runtime-зависимости и границы

- В репозитории нет импортов из `../video-editor`, `../harness-video-editor`. Старый Python-репозиторий `../video-editor` не изменять.
- **Плагин самодостаточен.** Он не читает и не ищет checkout `madvoice`, его `.venv` или `models`; `madvoicePath` и `DSH_VIDEO_EDITOR_MADVOICE_DIR` удалены. Всё необходимое для работы рантайма лежит в `<dataDir>/runtime/`: `ffmpeg/` (сборка BtbN GPL), `uv/` (pinned 0.11.26), `python/` (управляемый CPython 3.12), `asr/venv/` (`numpy==2.5.3`, `onnxruntime==1.24.4`; для `dml` на Windows — `onnxruntime-directml==1.24.4`), `asr/models/` (GigaAM-v4 ONNX fp32, опционально fp16, `runtime_config_v4.json`, `silero_vad.onnx`, манифест `.ve-models.json`). Подготовка идёт из публичных источников и после неё сеть не нужна.
- Код ASR-адаптера и экспорта — в этом репозитории: `python/video_editor_asr/{__init__,mel,vad,gigaam,text}.py`, `python/gigaam_transcribe.py`, `python/export_gigaam_v4.py`; всё входит в `package.json#files` (`python`). Исторически адаптер и экспорт основаны на MIT-коде `madvoice`, но runtime-зависимости от его checkout больше нет; новые правки ASR делайте здесь и покрывайте тестами.
- ffmpeg/ffprobe: если задан `config.ffmpegPath`/`ffprobePath` или env `DSH_VIDEO_EDITOR_FFMPEG`/`FFMPEG_PATH` — используется он; иначе управляемая сборка в `<dataDir>/runtime/ffmpeg`, затем `PATH` и WinGet. Если ничего нет, `ensureFfmpeg` скачивает BtbN GPL (Windows/Linux x64/arm64; для macOS автозагрузки нет — нужен системный ffmpeg). Запуск только через `spawn` без shell.
- `uv`/CPython/пакеты/экспорт моделей требуют сети только при первой подготовке (или после удаления `runtime/`). Ошибки подготовки возвращаются как `E500` с указанием журнала `<dataDir>/runtime/provision.log`.
- Новые переносимые вещи должны попадать в этот репозиторий и иметь тесты.

## Команды

```powershell
npm.cmd install
npm.cmd run typecheck
npm.cmd run build
npm.cmd run test
npm.cmd run check
```

Используйте `npm.cmd` (PowerShell блокирует `npm.ps1`). В этом окружении нет `pnpm`. В pwsh вывод npm в stderr даёт ложный `exit 1`; проверяйте `$LASTEXITCODE` после `cmd /c "npm.cmd run check" *> "$env:TEMP\ve-check.log"`.

## Инварианты, которые нельзя ломать

1. **Per-project гейтинг.** В проекте без включения у агента нет инструментов `video_*`, промпт-секции и навыка `video-editor`; вкладки в `conversation.view` нет. Включение привязано к DSH workspace через `workspaceRegistry.resolveBySession(sessionId)` и `defaultEnvironmentId`, а не к cwd сессии. Глобальная панель «Видео» сама по себе не даёт проекту инструментов: она отправляет `workspace_enable`/`workspace_disable` по `workspaceId`, который Host проверяет через `workspaceRegistry.get`.
2. **Инструменты — только на скоупе агента.** `createVideoTools()` создаёт определения один раз; `AgentGate` регистрирует их через `agent.ctx.get('tools').register(...)` при включённом проекте и снимает через disposers при выключении/выгрузке. Не возвращайте глобальную регистрацию с deny-маской.
3. **Сервисы агента читаются через `ctx.get(name)`.** Прямое `agent.ctx.skills`/`agent.ctx.systemPrompt` без inject бросает в Cordis `cannot get property ... without inject`.
4. **Состояние gate переживает перезагрузку.** Книга `AgentState` лежит в `globalThis` под `Symbol.for('@madteacher/dsh-video-editor/agent-gate-states')`; `AgentGate.dispose()` снимает привязанное к живым агентам. Не заменяйте это обычным `Map` экземпляра.
5. **POST-маршруты только через `handler`.** `resource`-маршруты DSH отвечают только на GET/HEAD. `projects`, `ui`, `editor`, `media`, `stream`, `upload` регистрируются через `handler` с `auth: 'required'`; upload и stream — Node-handler, сами проверяют метод (`405`).
6. **Выделение не будит агента.** `selection_set` вызывает `agent.inject(message)` без запуска хода; сообщение имеет `source.kind = 'video-editor'`, маркер `[video-editor selection]`, JSON до 8 КБ. `video_selection_get` читает durable-историю сессии, затем память процесса.
7. **Команда `/video_editor` — пользовательская.** Инструменты агента не меняют включение проекта. `recordInput: false`.
8. **Без `@deepseek-ai/*` в runtime.** Host и клиент типизируют DSH-контекст структурно; React берётся из загрузчика клиента (`require('react')`). Бандл клиента — один lazy-CJS `window.__ModuleLoader__.load({ id, factory(require) })`.
9. **Реестр устойчив к повреждению.** `state.json` пишется атомарно; BOM и невалидные записи игнорируются, плагин загружается с пустым списком.
10. **Тексты UI и промпта — на русском** (английский словарь в клиенте — для локали en). Не обещайте возможностей, которых нет.
11. **Глобальная панель не зависит от активной сессии.** `sidebar.panellist` (id `video-editor`, order 20) и `main` (key `video-editor`) регистрируются, пока активен плагин; список открытых проектов приходит из `useWorkspaces`. Не переносите панель в `conversation.view` и не привязывайте к `sessionId`.
12. **Исходники пользователя неприкосновенны.** Видео не изменяется; импорт по пути ссылается на файл на месте, загрузка из браузера создаёт копию в `<dataDir>/editor/<workspaceId>/uploads/`. Все данные проектов — в `<dataDir>/editor/<workspaceId>/projects/<projectId>/`. `deleteProject` удаляет только каталог проекта (рендеры, кадры, история) и загруженную копию, лежащую внутри `<workspaceDir>/uploads/`; исходник, подключённый по пути, остаётся. `media`/`stream` проверяют projectId и не выходят за каталог проекта.
13. **Основной предпросмотр — потоковый MSE, а не загрузка всего файла в память.** `/video-editor/stream` отдаёт fragmented MP4 из ffmpeg; H.264/AAC remux-ится, остальное транскодируется в H.264/AAC. Клиент читает `response.body.getReader()` и добавляет чанки в `SourceBuffer` с ожиданием `updateend`, держит буфер ограниченным (backpressure ~40 с впереди, удаление старого при >120 с), при перемотке вне буфера перезапускает поток с целевого времени; `timestampOffset = startAt`, `ms.duration = effectiveDuration`. Прямой `<video src="/video-editor/media...">` не использовать как основной путь: в `dsh-app://` он не имеет seekable-диапазонов. Blob-URL (fetch `/video-editor/media` целиком) — только резервный fallback при недоступности MSE/кодека; не делайте его основным и не убирайте fallback.
14. **Черновик масштабирует субтитры.** `draft:true` уменьшает кадр вдвое, поэтому `scaleStyleForDraft` уменьшает шрифт, `marginV` и обводку вдвое (тесты ждут `Arial,25`, outline 2, margin 50 для стиля 50/4/100).
15. **Финальный рендер — только по явному согласию пользователя.** По умолчанию `draft:true`; не запускайте `draft:false` на реальных видео без согласия. После рендера проверяйте результат `video_frames {source:"output"}`.
16. **История правок — отдельный `history.json`.** Снимок `{title, cuts, settings, style}`; лимит 50; `pushHistory` вызывается до мутации (кроме no-op), новая правка очищает `future`; `undo`/`redo` при пустой истории дают `E409`. Транскрипт и рендеры/кадры не откатываются и не удаляются. Не кладите историю в `project.json` и не делайте откат рендеров «для симметрии».
17. **Загрузка — только потоком на диск.** `/video-editor/upload` пишет тело запроса чанками в `uploads/` (`createWriteStream`), не собирая его в памяти; лимит `MAX_UPLOAD_BYTES` = 8 ГиБ (`413`); имя очищается от путей и опасных символов; расширение из белого списка (`400`); при слишком большом теле/ошибке импорта временный файл удаляется; `405` на не-POST. Не заменяйте это чтением `req` целиком в буфер.
18. **Кадрирование — окно со смещением.** `cropX`/`cropY` — проценты доступного хода (−50…50, 0 — центр), `scale=W:H:force_original_aspect_ratio=increase:flags=lanczos,crop=W:H:(iw-W)*fx:(ih-H)*fy`, `fx=0.5+cropX/100`, `fy=0.5+cropY/100`. Для `source` обрезки нет; если по оси нет запаса (16:9 → `vertical` по вертикали), смещение по этой оси ничего не меняет — это ожидаемо. `normalizeSettings` мигрирует старые проекты без полей в `cropX:0, cropY:0`.
19. **Таймлайн и drag.** UI локально зеркалит `keepSegments` (`computeKeepSegments`) для предпросмотра во время перетаскивания; по `pointerup` при реальном изменении вызывает `cut_update {index (с 1), start, end}`; `index` — номер реза в отсортированном `project.cuts` уже в момент нажатия. `updateCut` валидирует границы, запрещает вырезать всё видео, сортирует резы по началу и пишет шаг истории. Не ломайте `pointercancel`-очистку и `touch-action: none`.
20. **Ручное кадрирование не WYSIWYG.** Слайдеры задают смещение окна, а не рамку на кадре; результат виден после рендера/в предпросмотре рендера. Субтитры редактируются через транскрипт/SRT, не в UI.
21. **Самодостаточный рантайм нельзя ломать обратно на `madvoice`.** Никаких поисков `../madvoice`, `~/Documents/GitHub/madvoice`, `.venv` или `models` соседнего проекта; не возвращайте `madvoicePath`/`DSH_VIDEO_EDITOR_MADVOICE_DIR`. Скачивание и установка — только внутри `<dataDir>/runtime` (плюс временный экспорт там же), с single-flight на процесс и понятными ошибками в `provision.log`. Модели считаются готовыми только при совпадении размеров с `.ve-models.json`; `rawModelsReady` — только для явного `asrModelsPath`. `asrProvider` по умолчанию `cpu`, `auto` → `cpu`, `dml` — только Windows и опционален. После успешного экспорта временные export-venv/cache/checkpoint/исходники удаляются, рабочий venv и модели остаются. Тёплый старт: `apply()` запускает `editor.warmup()` в фоне (если `DSH_VIDEO_EDITOR_AUTO_PROVISION !== '0'`), а каждая операция ждёт `ensureAsrRuntime`/`ensureFfmpeg`. Тесты `tests/runtime.test.ts` не должны ходить в сеть — проверяйте чистые функции/подготовленные каталоги; реальное скачивание проверяется отдельным прогоном.

## Проверка в живом DSH

Плагин установлен в профиль `desktop` как link на этот репозиторий (включён `include:video-editor`, workspace `video-editor`). После `npm.cmd run build`:

- host перезагружается через Plugin Manager: `set_plugin` для `include:video-editor` → `enabled: false`, затем `enabled: true`;
- клиентский бандл подхватывается HMR/перезагрузкой окна;
- проверьте `cordis_inspect`: слоты `sidebar.panellist` и `main`, `conversation.view` (вкладка только при включённом проекте), `Tool.listTools` (только у агента включённого проекта).

Живая проверка (31.12.2026):

- 24-секундный клип, проект `p-mybja2es-4a04`: GigaAM-v4 на CPU — 32 слова, 6 реплик; вкладка с предпросмотром, клик по реплике перематывает, метки/«Вырезать диапазон» создают рез, «Отправить агенту» доставляет `timeRange` 0.936–2.097, `video_selection_get` его возвращает; черновики source 960×540 и vertical 540×960 проверены кадрами, вшитые субтитры читаемы; после «Оставить только его» — один сегмент 1.161 с и вертикальный черновик 0:01.2.
- **«Основы Dart»**: `C:\Users\MADTeacher\Desktop\Основы Dart.mp4` (1920×1080, 30 fps, h264/aac Main/4.0, 21:43.7, 356 715 206 байт), проект `p-mybjtm1e-ac98`; импорт, GigaAM-v4 на CPU — 2014 слов (~13 тыс. знаков), `video_cut {action:"suggest", silence:0.8}` — 56 резов, 57 keep-сегментов, `outputDuration` 1229.838 с; проект переименован в «Основы Dart — финальный монтаж».
- Потоковый предпросмотр в живом DSH: бейдж «Потоковый предпросмотр (ffmpeg → MSE), память не растёт на весь файл»; клик по реплике `0:10.1` перемотал на `0:10.1 / 21:43.7`, кадр сменился, режим остался потоковым. Память инструментально (DevTools) не профилировалась — ограничение буфера обеспечивается backpressure/вытеснением в коде, а не измерением.
- Ручное кадрирование: временный проект (удалён) с первыми 5 секундами, `format:"vertical", draft:true, cropX:-35, cropY:20` → черновик 540×960, 5.0 с, 193 505 байт; кадр `frame-mybk19p9-01.png` просмотрен — окно смещено влево. Проект удалён через `video_project {action:"delete"}`, исходник на рабочем столе сохранился. Вертикальное смещение отдельно проверено тестом на портретном исходнике (`cropY:-50` vs `+50` — PNG различаются); для 16:9 → vertical запаса по вертикали нет.
- **Финальный рендер «Основы Dart»** (по явному согласию пользователя): `{format:"source", draft:false, subtitles:"burn", cropX:0, cropY:0}`; рендер `r-mybk4r3y-f112` — `...\projects\p-mybjtm1e-ac98\renders\render-mybk2gre-source-final.mp4`, 325 926 753 байт (~310,8 МиБ), 1920×1080, 1230.145 с (20:30.1), 56 резов, ASS-субтитры вшиты; ~107 с. PNG-кадры на 2, 300, 700, 1100, 1225 с (`frames/frame-mybk4r63-01.png` … `-05.png`) просмотрены: 1920×1080, без чёрных кадров; субтитры видны на 2, 700, 1100, 1225 с, на 300 с — кадр с браузером без субтитров (пауза между репликами).
- Вкладка живьём: селектор проекта, кнопки «Переименовать»/«Удалить проект»/«Отменить»/«Повторить»/«Загрузить файл с компьютера» присутствуют, бейдж MSE-предпросмотра, дорожки «Видео»/«Резы»/«Субтитры», сводка «Резы: 56 · Останется фрагментов: 20:29.8». **Не проверялись живым взаимодействием:** перетаскивание блока реза мышью, системный file picker загрузки, нажатия кнопок undo/redo/Ctrl+Z в браузере — из-за параллельной активности другого агента в том же окне DSH. Эти части покрыты тестами движка/HTTP/инструментов и сборкой клиента, но не ручным UI-прогоном.
- **Чистая подготовка рантайма (0.4.0):** до запуска в `C:\Users\MADTeacher\.dsh-video-editor\runtime` не было ничего. `VideoEditorEngine({dataDir})` без переопределений выполнил `warmup()` за 108 с: `uv 0.11.26` (24 928 660 байт) → управляемый CPython 3.12 → export-venv (torch/torchaudio 2.10.0 CPU, onnx 1.19.1 и др.) → исходники GigaAM @`323ca69…` (676 003 байт) → `onnx/v4_ctc_encoder.onnx` 951 919 907 байт + `runtime_config_v4.json` 2 235 байт + `silero_vad.onnx` 2 243 022 байт → `asr/venv` (`numpy 2.5.3`, `onnxruntime 1.24.4`); временные export-venv/cache/checkpoint/исходники удалены. Сразу после этого `transcribe(force:true)` на 24-секундном проекте дал 32 слова (`gigaam-v4-e2e-cpu`) за 3 с, `render` — черновик 540×960, 1.161 с. В коде нет обращений к `madvoice`.
- **Автозагрузка ffmpeg:** временный `dataDir`, подменённый `LOCALAPPDATA` (WinGet скрыт), в `PATH` ffmpeg нет — `ensureFfmpeg` скачал BtbN GPL zip за 9 с, `ffmpeg -version`/`ffprobe -version` работают (ffmpeg.exe 167 МБ); временный каталог удалён.
- **Живой DSH:** после перезагрузки плагина `video_transcribe {projectId:"p-mybja2es-4a04", force:true}` вернул 32 слова с источником `gigaam-v4-e2e-cpu` через управляемый рантайм. Статус рантайма (`runtime.ffmpeg`, `runtime.asr.state/stage/logFile`) отдаётся в `EditorState`; в живом UI под шапкой вкладки видна зелёная строка «Локальный рантайм готов: ffmpeg и распознавание GigaAM (CPU). Интернет для работы не нужен.». Сценарий баннера «идёт подготовка» на чистом UI не наблюдался (подготовка проверена прямым вызовом движка).
- Тесты: `npm.cmd run check` — 11 файлов, 55 тестов passed; интеграционный тест движка покрывает и `draft:false`.

Тестовый проект и его исходник (`%TEMP%\ve-live\lecture-24s.mp4`) оставлены для демонстрации; проект хранится в `C:\Users\MADTeacher\.dsh-video-editor\editor\d149d8fb-277d-4018-8037-aaaaa58b3269\projects\p-mybja2es-4a04`.

## Тесты

- `tests/fixtures.ts` генерирует 4-секундный клип через реальный ffmpeg; тесты `ffmpeg`, `editor`, `tools` (движок), `routes` (редактор) пропускаются, если полной сборки нет.
- `tests/editor.test.ts`: импорт, SRT, suggest, add/remove, стиль, draft vertical burn (ASS с масштабированными метриками), SRT/ASS, кадры, второй landscape off, финальный рендер; кадрирование (сравнение PNG: горизонтальный сдвиг и вертикальный `cropY` на портретном исходнике), `previewPlan`, undo/redo, `updateCut`, rename/delete.
- `tests/tools.test.ts`: JSON-схемы 12 инструментов, per-project gate, гайды, выделение и end-to-end инструменты с реальным движком (update/undo/redo, crop, rename/delete, ошибки).
- `tests/routes.test.ts`: UI-команды (включая import/cut_update/style_set/undo/redo/project_rename/project_delete/render/transcribe), GET editor, HTTP Range через настоящий сервер (200/206/416), traversal→404, отсутствие редактора→500, поток `/video-editor/stream` (fragmented MP4, `x-mse-mime`) и реальный POST `/video-editor/upload` (импорт, удаление загруженной копии, `400` на `.exe`).
- `tests/runtime.test.ts` (без сети): манифест моделей и проверка размеров, пороги `rawModelsReady`, приоритет управляемого ffmpeg и `ensureFfmpeg` без скачивания при готовом рантайме, статусы `not_installed`→`ready`, `ensureAsrRuntime` без сети для подготовленного каталога, разрешение провайдеров `cpu/auto/dml`.
- `tests/subtitles.test.ts`: реплики, переносы, SRT/ASS, цвета, стили форматов, ремаппинг.

## Стиль работы с репозиторием

- Не коммитьте `dist/`, `node_modules/` и временные логи (в `.gitignore`); перед коммитом запускайте `npm.cmd run check`, `git diff --check`.
- Держите тесты рядом с изменениями: реестр, выделение, сервис, маршруты, инструменты, команды, gate, ffmpeg, рантайм, субтитры, движок.
- Не редактируйте состояние плагина вручную в продакшене; для включения используйте панель «Видео», команду `/video_editor enable` или кнопку UI. Формат `state.json` и BOM-устойчивость сохраняйте.
- Старый Python-репозиторий `../video-editor` не изменяется в рамках работ над плагином. Не оставляйте в нём временные файлы.
- При правках `src/host/editor.ts` или `tools.ts` проверяйте, что `guide.ts` и этот файл не описывают несуществующих возможностей.

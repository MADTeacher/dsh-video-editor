# AGENTS.md

Руководство для агентов, работающих с репозиторием `dsh-video-editor` (разработка плагина). Пользовательская и агентная документация самого плагина – в [README.md](./README.md), [docs/USER_GUIDE.md](./docs/USER_GUIDE.md), [docs/TOOLS.md](./docs/TOOLS.md), [docs/CONFIGURATION.md](./docs/CONFIGURATION.md) и [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md); текст для агента внутри DSH – в `src/host/guide.ts`.

## Что это

Самодостаточный плагин DeepSeek Harness (`@madteacher/dsh-video-editor`, версия 0.4.0): локальный агент-first видеоредактор. Агент монтирует видео инструментами `video_*` в чате, а вкладка «Видео» в `conversation.view` показывает потоковый предпросмотр, многодорожечный таймлайн исходника, транскрипт, резы, настройки рендера и результат, даёт выделять диапазоны и отправлять их агенту, перетаскивать резы, загружать файлы, управлять проектами и отменять правки. В левом меню DSH есть глобальная панель «Видео» для выбора открытого workspace и подключения редактора; включение также доступно командой `/video_editor enable`. На чистой машине плагин сам скачивает ffmpeg, Python-окружение и модели GigaAM в `<dataDir>/runtime`; внешние репозитории и системный Python не нужны.

Подробная карта файлов, HTTP-маршрутов и ключевых решений – в [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md).

## Команды

```powershell
npm.cmd install
npm.cmd run typecheck
npm.cmd run build
npm.cmd run test
npm.cmd run check
```

Используйте `npm.cmd` (PowerShell блокирует `npm.ps1`). В этом окружении нет `pnpm`. В pwsh вывод npm в stderr даёт ложный `exit 1`; проверяйте `$LASTEXITCODE` после `cmd /c "npm.cmd run check" *> "$env:TEMP\ve-check.log"`. Перед коммитом запускайте `npm.cmd run check` и `git diff --check`.

## Runtime-зависимости и границы

- В репозитории нет импортов из внешних локальных репозиториев (включая Python-прототип); их не изменяйте в рамках работ над плагином.
- **Плагин самодостаточен.** Он не читает и не ищет внешние checkout-ы, их `.venv` или `models` (исторические `madvoicePath` и `DSH_VIDEO_EDITOR_MADVOICE_DIR` удалены). Всё необходимое для работы рантайма лежит в `<dataDir>/runtime/`: `ffmpeg/` (сборка BtbN GPL), `uv/` (pinned 0.11.26), `python/` (управляемый CPython 3.12), `asr/venv/` (`numpy==2.5.3`, `onnxruntime==1.24.4`; для `dml` на Windows – `onnxruntime-directml==1.24.4`), `asr/models/` (GigaAM-v4 ONNX fp32, опционально fp16, `runtime_config_v4.json`, `silero_vad.onnx`, манифест `.ve-models.json`). Подготовка идёт из публичных источников, после неё сеть не нужна.
- Код ASR-адаптера и экспорта – в этом репозитории: `python/video_editor_asr/{__init__,mel,vad,gigaam,text}.py`, `python/gigaam_transcribe.py`, `python/export_gigaam_v4.py`; всё входит в `package.json#files` (`python`). Исторически адаптер и экспорт основаны на MIT-коде `madvoice` (только provenance в `THIRD_PARTY_NOTICES.md`), runtime-зависимости от него нет; новые правки ASR делайте здесь и покрывайте тестами.
- ffmpeg/ffprobe: если задан `config.ffmpegPath`/`ffprobePath` или env `DSH_VIDEO_EDITOR_FFMPEG`/`FFMPEG_PATH` – используется он; иначе управляемая сборка в `<dataDir>/runtime/ffmpeg`, затем `PATH` и WinGet. Если ничего нет, `ensureFfmpeg` скачивает BtbN GPL (Windows/Linux x64/arm64; для macOS автозагрузки нет – нужен системный ffmpeg). Запуск только через `spawn` без shell.
- `uv`/CPython/пакеты/экспорт моделей требуют сети только при первой подготовке (или после удаления `runtime/`). Ошибки подготовки возвращаются как `E500` с указанием журнала `<dataDir>/runtime/provision.log`.
- Новые переносимые вещи должны попадать в этот репозиторий и иметь тесты.

## Инварианты, которые нельзя ломать

### Гейтинг и инструменты агента

1. **Per-project гейтинг.** В проекте без включения у агента нет инструментов `video_*`, промпт-секции и навыка `video-editor`; вкладки в `conversation.view` нет. Включение привязано к DSH workspace через `workspaceRegistry.resolveBySession(sessionId)` и `defaultEnvironmentId`, а не к cwd сессии. Глобальная панель «Видео» сама по себе не даёт проекту инструментов: она отправляет `workspace_enable`/`workspace_disable` по `workspaceId`, который Host проверяет через `workspaceRegistry.get`.
2. **Инструменты – только на скоупе агента.** `createVideoTools()` создаёт определения один раз; `AgentGate` регистрирует их через `agent.ctx.get('tools').register(...)` при включённом проекте и снимает через disposers при выключении/выгрузке. Не возвращайте глобальную регистрацию с deny-маской.
3. **Сервисы агента читаются через `ctx.get(name)`.** Прямое `agent.ctx.skills`/`agent.ctx.systemPrompt` без inject бросает в Cordis `cannot get property ... without inject`.
4. **Состояние gate переживает перезагрузку.** Книга `AgentState` лежит в `globalThis` под `Symbol.for('@madteacher/dsh-video-editor/agent-gate-states')`; `AgentGate.dispose()` снимает привязанное к живым агентам. Не заменяйте это обычным `Map` экземпляра.
5. **Без импорта `@deepseek-ai/*` в runtime.** Host и клиент типизируют DSH-контекст структурно; React берётся из загрузчика клиента (`require('react')`). Бандл клиента – один lazy-CJS `window.__ModuleLoader__.load({ id, factory(require) })`.
6. **Глобальная панель не зависит от активной сессии.** `sidebar.panellist` (id `video-editor`, order 20) и `main` (key `video-editor`) регистрируются, пока активен плагин; список открытых проектов приходит из `useWorkspaces`. Не переносите панель в `conversation.view` и не привязывайте к `sessionId`.
7. **Команда `/video_editor` – пользовательская.** Инструменты агента не меняют включение проекта. `recordInput: false`.
8. **Тексты UI и промпта – на русском** (английский словарь в клиенте – для локали en). Не обещайте возможностей, которых нет.

### Данные, выделение и маршруты

9. **Реестр устойчив к повреждению.** `state.json` пишется атомарно; BOM и невалидные записи игнорируются, плагин загружается с пустым списком.
10. **Исходники пользователя неприкосновенны.** Видео не изменяется; импорт по пути ссылается на файл на месте, загрузка из браузера создаёт копию в `<dataDir>/editor/<workspaceId>/uploads/`. Все данные проектов – в `<dataDir>/editor/<workspaceId>/projects/<projectId>/`. `deleteProject` удаляет только каталог проекта (рендеры, кадры, история) и загруженную копию, лежащую внутри `<workspaceId>/uploads/`; исходник, подключённый по пути, остаётся. `media`/`stream` проверяют projectId и не выходят за каталог проекта.
11. **POST-маршруты только через `handler`.** `resource`-маршруты DSH отвечают только на GET/HEAD. `projects`, `ui`, `editor`, `media`, `stream`, `upload` регистрируются через `handler` с `auth: 'required'`; upload и stream – Node-handler, сами проверяют метод (`405`).
12. **Выделение не будит агента.** `selection_set` вызывает `agent.inject(message)` без запуска хода; сообщение имеет `source.kind = 'video-editor'`, маркер `[video-editor selection]`, JSON до 8 КБ. `video_selection_get` читает durable-историю сессии, затем память процесса.
13. **Загрузка – только потоком на диск.** `/video-editor/upload` пишет тело запроса чанками в `uploads/` (`createWriteStream`), не собирая его в памяти; лимит `MAX_UPLOAD_BYTES` = 8 ГиБ (`413`); имя очищается от путей и опасных символов; расширение из белого списка (`400`); при слишком большом теле/ошибке импорта временный файл удаляется; `405` на не-POST. Не заменяйте это чтением `req` целиком в буфер.

### Предпросмотр, монтаж и рендер

14. **Основной предпросмотр – потоковый MSE, а не загрузка всего файла в память.** `/video-editor/stream` отдаёт fragmented MP4 из ffmpeg; H.264/AAC remux-ится, остальное транскодируется в H.264/AAC. Клиент читает `response.body.getReader()` и добавляет чанки в `SourceBuffer` с ожиданием `updateend`, держит буфер ограниченным (backpressure ~40 с впереди, удаление старого при >120 с), при перемотке вне буфера перезапускает поток с целевого времени; `timestampOffset = startAt`, `ms.duration = effectiveDuration`. Прямой `<video src="/video-editor/media...">` не использовать как основной путь: в `dsh-app://` он не имеет seekable-диапазонов. Blob-URL (fetch `/video-editor/media` целиком) – только резервный fallback при недоступности MSE/кодека; не делайте его основным и не убирайте fallback.
15. **Черновик масштабирует субтитры.** `draft:true` уменьшает кадр вдвое, поэтому `scaleStyleForDraft` уменьшает шрифт, `marginV` и обводку вдвое (тесты ждут `Arial,25`, outline 2, margin 50 для стиля 50/4/100).
16. **Финальный рендер – только по явному согласию пользователя.** По умолчанию `draft:true`; не запускайте `draft:false` на реальных видео без согласия. После рендера проверяйте результат `video_frames {source:"output"}`.
17. **История правок – отдельный `history.json`.** Снимок `{title, cuts, settings, style}`; лимит 50; `pushHistory` вызывается до мутации (кроме no-op), новая правка очищает `future`; `undo`/`redo` при пустой истории дают `E409`. Транскрипт и рендеры/кадры не откатываются и не удаляются. Не кладите историю в `project.json` и не делайте откат рендеров «для симметрии».
18. **Кадрирование – окно со смещением.** `cropX`/`cropY` – проценты доступного хода (−50…50, 0 – центр), `scale=W:H:force_original_aspect_ratio=increase:flags=lanczos,crop=W:H:(iw-W)*fx:(ih-H)*fy`, `fx=0.5+cropX/100`, `fy=0.5+cropY/100`. Для `source` обрезки нет; если по оси нет запаса (16:9 → `vertical` по вертикали), смещение по этой оси ничего не меняет – это ожидаемо. `normalizeSettings` мигрирует старые проекты без полей в `cropX:0, cropY:0`.
19. **Таймлайн и drag.** UI локально зеркалит `keepSegments` (`computeKeepSegments`) для предпросмотра во время перетаскивания; по `pointerup` при реальном изменении вызывает `cut_update {index (с 1), start, end}`; `index` – номер реза в отсортированном `project.cuts` уже в момент нажатия. `updateCut` валидирует границы, запрещает вырезать всё видео, сортирует резы по началу и пишет шаг истории. Не ломайте `pointercancel`-очистку и `touch-action: none`.
20. **Ручное кадрирование не WYSIWYG.** Слайдеры задают смещение окна, а не рамку на кадре; результат виден после рендера/в предпросмотре рендера. Субтитры редактируются через транскрипт/SRT, не в UI.

### Самодостаточный рантайм

21. **Рантайм нельзя ломать обратно на внешние checkout-ы.** Никаких поисков внешних репозиториев, их `.venv` или `models`; не возвращайте `madvoicePath`/`DSH_VIDEO_EDITOR_MADVOICE_DIR`. Скачивание и установка – только внутри `<dataDir>/runtime` (плюс временный экспорт там же), с single-flight на процесс и понятными ошибками в `provision.log`. Модели считаются готовыми только при совпадении размеров с `.ve-models.json`; `rawModelsReady` – только для явного `asrModelsPath`. `asrProvider` по умолчанию `cpu`, `auto` → `cpu`, `dml` – только Windows и опционален. После успешного экспорта временные export-venv/cache/checkpoint/исходники удаляются, рабочий venv и модели остаются. Тёплый старт: `apply()` запускает `editor.warmup()` в фоне (если `DSH_VIDEO_EDITOR_AUTO_PROVISION !== '0'`), а каждая операция ждёт `ensureAsrRuntime`/`ensureFfmpeg`. Тесты `tests/runtime.test.ts` не должны ходить в сеть – проверяйте чистые функции/подготовленные каталоги; реальное скачивание проверяется отдельным прогоном.

## Тесты

- `tests/fixtures.ts` генерирует 4-секундный клип через реальный ffmpeg; тесты `ffmpeg`, `editor`, `tools` (движок), `routes` (редактор) пропускаются, если полной сборки нет.
- `tests/editor.test.ts`: импорт, SRT, suggest, add/remove, стиль, draft vertical burn (ASS с масштабированными метриками), SRT/ASS, кадры, второй landscape off, финальный рендер; кадрирование (сравнение PNG: горизонтальный сдвиг и вертикальный `cropY` на портретном исходнике), `previewPlan`, undo/redo, `updateCut`, rename/delete.
- `tests/tools.test.ts`: JSON-схемы 12 инструментов, per-project gate, гайды, выделение и end-to-end инструменты с реальным движком (update/undo/redo, crop, rename/delete, ошибки).
- `tests/routes.test.ts`: UI-команды (включая import/cut_update/style_set/undo/redo/project_rename/project_delete/render/transcribe), GET editor, HTTP Range через настоящий сервер (200/206/416), traversal→404, отсутствие редактора→500, поток `/video-editor/stream` (fragmented MP4, `x-mse-mime`) и реальный POST `/video-editor/upload` (импорт, удаление загруженной копии, `400` на `.exe`).
- `tests/runtime.test.ts` (без сети): манифест моделей и проверка размеров, пороги `rawModelsReady`, приоритет управляемого ffmpeg и `ensureFfmpeg` без скачивания при готовом рантайме, статусы `not_installed`→`ready`, `ensureAsrRuntime` без сети для подготовленного каталога, разрешение провайдеров `cpu/auto/dml`.
- `tests/subtitles.test.ts`: реплики, переносы, SRT/ASS, цвета, стили форматов, ремаппинг.
- `tests/gate.test.ts`, `tests/service.test.ts`, `tests/registry.test.ts`, `tests/selection.test.ts`, `tests/commands.test.ts`, `tests/ffmpeg.test.ts`: гейтинг, сервис, реестр, выделение, команды, поиск ffmpeg.

## Проверка в живом DSH

Плагин устанавливается в профиль `desktop` как link на этот репозиторий (включён `include:video-editor`, workspace `video-editor`). После `npm.cmd run build`:

- host перезагружается через Plugin Manager: `set_plugin` для `include:video-editor` → `enabled: false`, затем `enabled: true`;
- клиентский бандл подхватывается HMR/перезагрузкой окна;
- проверьте `cordis_inspect`: слоты `sidebar.panellist` и `main`, `conversation.view` (вкладка только при включённом проекте), `Tool.listTools` (только у агента включённого проекта).

Что подтверждено живыми прогонами (Windows 11, DSH Desktop 0.4.0-rc.1): импорт, GigaAM-v4 на CPU и на DirectML (AMD Radeon 8060S; на длинной лекции DML быстрее CPU примерно на четверть, текст совпадает; CUDA-провайдер не реализован), `suggest` по паузам на длинном ролике, ручное кадрирование с проверкой PNG-кадров, выделение из вкладки через `video_selection_get`, потоковый MSE-предпросмотр с seek по реплике, черновые и финальный рендеры с вшитыми субтитрами, чистая подготовка рантайма (`warmup()` без переопределений, ~108 с на машине проверки) и автозагрузка ffmpeg. **Не проверялись живым взаимодействием:** перетаскивание блока реза мышью, системный file picker загрузки, нажатия кнопок undo/redo и Ctrl+Z в браузере, баннер подготовки на чистом UI. Эти части покрыты тестами движка/HTTP/инструментов и сборкой клиента, но не ручным UI-прогоном. Потребление памяти в MSE-режиме инструментально (DevTools) не профилировалось – ограничение буфера обеспечивается backpressure/вытеснением в коде.

Данные живых проверок (проекты, рендеры, скачанный рантайм) хранятся вне репозитория, в `<dataDir>`; в git они не попадают.

## Стиль работы с репозиторием

- Не коммитьте `dist/`, `node_modules/` и временные логи (в `.gitignore`); перед коммитом запускайте `npm.cmd run check`, `git diff --check`.
- Держите тесты рядом с изменениями: реестр, выделение, сервис, маршруты, инструменты, команды, gate, ffmpeg, рантайм, субтитры, движок.
- При изменении поведения обновляйте документацию по назначению: пользовательские сценарии – `README.md`/`docs/USER_GUIDE.md`, инструменты – `docs/TOOLS.md` и `src/host/guide.ts`, конфигурацию/рантайм – `docs/CONFIGURATION.md`, архитектуру/маршруты – `docs/ARCHITECTURE.md`, историю – `CHANGELOG.md`. Не дублируйте один и тот же текст в нескольких местах без необходимости.
- Не редактируйте состояние плагина вручную в продакшене; для включения используйте панель «Видео», команду `/video_editor enable` или кнопку UI. Формат `state.json` и BOM-устойчивость сохраняйте.
- Не изменяйте внешние локальные репозитории и не оставляйте в них временные файлы: все изменения по плагину ведутся в этом репозитории.
- При правках `src/host/editor.ts` или `tools.ts` проверяйте, что `guide.ts` и документация не описывают несуществующих возможностей.

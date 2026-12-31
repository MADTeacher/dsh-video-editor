# Архитектура и исходники

Плагин состоит из Cordis host-части (Node/TypeScript), клиентского бандла (React из загрузчика DSH) и Python-скриптов ASR, которые запускаются в управляемом окружении плагина. Runtime-зависимостей, кроме Node, встроенных модулей и React из загрузчика клиента, нет.

## Карта репозитория

```text
dsh-video-editor/
├── index.js                      ESM-вход host-плагина (реэкспорт dist/host/index.js)
├── cordis.patch.yml              вставка строки video-editor в профиль
├── package.json                  манифест плагина, скрипты сборки/тестов, список файлов пакета
├── scripts/
│   └── build.mjs                 esbuild: host ESM + client lazy-CJS
├── src/
│   ├── shared/
│   │   └── contracts.ts          типы, имена инструментов/команд/маршрутов
│   ├── host/
│   │   ├── index.ts              apply(): конфиг, реестр, сервис, движок, gate, команды, маршруты
│   │   ├── registry.ts           ProjectRegistry: state.json
│   │   ├── service.ts            VideoEditorService: проект по сессии/workspaceId, состояние, выделения
│   │   ├── gate.ts               AgentGate: инструменты/промпт/навык на скоупе агента
│   │   ├── tools.ts              инструменты video_* и их контекст/ошибки
│   │   ├── editor.ts             VideoEditorEngine: импорт, загрузка, транскрипт, резы/update, undo/redo, проекты, рендер с crop, previewPlan (MSE), кадры
│   │   ├── ffmpeg.ts             поиск ffmpeg/ffprobe (включая управляемую сборку), spawn без shell, probeMedia
│   │   ├── runtime.ts            самодостаточная подготовка: uv/Python/export GigaAM/ffmpeg, манифесты, single-flight, журнал
│   │   ├── subtitles.ts          SRT/ASS, реплики из слов, пересчёт таймкодов
│   │   ├── routes.ts             маршруты, UI-команды, медиа-поток с Range, stream (ffmpeg stdout), upload (поток на диск)
│   │   ├── commands.ts           слэш-команда /video_editor
│   │   ├── selection.ts          нормализация, сборка/разбор выделения, чтение истории
│   │   ├── guide.ts              промпт, навык и тематические гайды агента (video_guide)
│   │   └── errors.ts             коды ошибок и конверт {ok:false,error}
│   └── client/
│       └── index.tsx             панель в левом меню, вкладка, MSE/Blob-предпросмотр, многодорожечный таймлайн с drag резов, загрузка, история, управление проектами
├── python/
│   ├── gigaam_transcribe.py      сайдкар GigaAM (JSON в stdout, UTF-8)
│   ├── export_gigaam_v4.py       одноразовый экспорт официального checkpoint GigaAM-v4 в ONNX (fp32, опционально fp16)
│   └── video_editor_asr/         адаптер ASR
│       ├── __init__.py           общие типы и ленивый диспетчер бэкендов
│       ├── mel.py                log-mel признаки на numpy (совместимы с GigaAM)
│       ├── vad.py                Silero VAD v5 на ONNX Runtime и сегментация речи
│       ├── gigaam.py             GigaAM-v4 CTC на ONNX Runtime, слова и таймкоды
│       └── text.py               разбор пунктуации в токенах
├── tests/                        vitest: реестр, выделение, сервис, маршруты, инструменты, gate, ffmpeg, рантайм, субтитры, движок
├── docs/                         руководства и справочники (USER_GUIDE, TOOLS, CONFIGURATION, ARCHITECTURE, UPSTREAM)
└── dist/                         результат npm run build (host/index.js, client.js); не коммитится
```

## Поток данных и гейтинг

1. `apply()` в `src/host/index.ts` читает конфиг, создаёт `ProjectRegistry`, `VideoEditorService`, `VideoEditorEngine`, определения инструментов и `AgentGate`; регистрирует команду, HTTP-маршруты и запускает фоновый `editor.warmup()` (если `DSH_VIDEO_EDITOR_AUTO_PROVISION !== '0'`).
2. Включение хранится в `state.json` по `workspaceId` (DSH workspace). `AgentGate` при включённом проекте регистрирует инструменты `video_*`, промпт-секцию и навык `video-editor` на контексте конкретного агента и снимает их через disposers при выключении/выгрузке. Сервисы агента читаются через `ctx.get(name)`, а не прямым свойством. Состояние gate хранится в `globalThis` под `Symbol.for('@madteacher/dsh-video-editor/agent-gate-states')`, чтобы переживать перезагрузку.
3. Слэш-команда `/video_editor enable|disable|status` — пользовательская, `recordInput: false`; инструменты агента не меняют включение.
4. Выделение из вкладки: клиент отправляет `POST /video-editor/ui` с `selection_set` (тело до 64 КБ) → host проверяет включённость и живого агента сессии, собирает сообщение `[video-editor selection]` с JSON до 8 КБ и вызывает `agent.inject(...)` без пробуждения агента → агент читает его через `video_selection_get` (durable-история сессии, затем память процесса).

## HTTP-маршруты

Все маршруты зарегистрированы через `handler` с `auth: 'required'`; ответы JSON или байты, `cache-control: no-store`. Node-handler’ы сами проверяют метод (`405`).

| Метод и путь | Назначение |
|---|---|
| `GET /video-editor/projects` | список включённых проектов (workspaceId, path, title, enabledAt) |
| `POST /video-editor/ui` | команды UI: `state`, `project_enable`, `project_disable`, `workspace_enable`, `workspace_disable`, `selection_set`, `import`, `cut_add`, `cut_update`, `cut_remove`, `cut_clear`, `cut_suggest`, `style_set`, `undo`, `redo`, `project_rename`, `project_delete`, `transcribe`, `render` |
| `GET /video-editor/editor?workspaceId&projectId?` | состояние редактора и активный проект для вкладки |
| `GET/HEAD /video-editor/media?workspaceId&projectId&kind=source\|output` | файл с `Accept-Ranges`, `206 Content-Range`, `416` при недопустимом диапазоне; защита от path traversal |
| `GET /video-editor/stream?workspaceId&projectId&kind=source\|output&start?` | потоковый предпросмотр: `video/mp4` (fragmented MP4) из stdout ffmpeg, заголовки `x-mse-mime`, `x-preview-transcode`, `x-preview-start`; процесс ffmpeg убивается при закрытии соединения |
| `POST /video-editor/upload?workspaceId&name&title?` | загрузка видео из браузера: тело запроса потоково пишется в `uploads/`, затем импортируется; `200 {ok, editor, project, upload:{name,bytes}}`; проверка расширения (`400`), лимит 8 ГиБ (`413`), `405` для других методов; при ошибке импорта загруженная копия удаляется |

Команды `state`, `project_enable`, `project_disable`, `selection_set` принимают `sessionId`; команды workspace и редактора – `workspaceId` (и `projectId`, где применимо). Аргументы: `import` – `args.path`/`args.title`; `cut_add` – `args.start`/`args.end`; `cut_update` – `args.index`, `args.start`, `args.end`; `cut_remove` – `args.index`; `style_set` – `args.format`/`args.draft`/`args.subtitles`/`args.cropX`/`args.cropY` и/или параметры стиля субтитров; `project_rename` – `args.title`; `project_delete` возвращает `extra.deleted = {id,title}` и новое состояние без проекта; `render` – `args.format`/`args.draft`/`args.subtitles`/`args.cropX`/`args.cropY`/`args.output`; `transcribe` – `args.force`.

## Ключевые решения

- **Без импорта `@deepseek-ai/*`.** Cordis-контекст описан структурно; бандл хоста – ESM, клиент – один lazy-CJS `window.__ModuleLoader__.load({ id, factory(require) })`; React берётся из загрузчика клиента через `require('react')`.
- **Самодостаточный рантайм.** Всё необходимое (ffmpeg, `uv`, CPython, Python-пакеты, ONNX-модели) плагин готовит в `<dataDir>/runtime/` из публичных источников и после подготовки работает офлайн. Код ASR-адаптера и экспорта лежит в этом репозитории (`python/`); внешние checkout-ы, виртуальные окружения и каталоги моделей не используются. Подготовка single-flight, запускается в фоне при загрузке и повторяется по требованию; ошибки попадают в `runtime/provision.log`.
- **Инструменты на скоупе агента.** `createVideoTools()` создаёт определения один раз; `AgentGate` регистрирует их при включении проекта и снимает при выключении/выгрузке. Глобальной регистрации с deny-маской нет.
- **Медиаотдача из DSH-процесса.** `/video-editor/media` отдаёт файл по Range-запросам; `/video-editor/stream` – fragmented MP4 из ffmpeg. Оба проверяют `workspaceId`/`projectId` и не выходят за каталог проекта. Основной режим предпросмотра вкладки – MSE: поток читается по чанкам, буфер ограничен (backpressure ~40 с впереди, удаление старого при >120 с), при перемотке вне буфера поток перезапускается. Blob-URL остаётся резервным при неподдерживаемом кодеке или недоступности MSE (в `dsh-app://` прямой `<video src="/video-editor/media...">` не имеет seekable-диапазонов).
- **Потоковая загрузка.** `/video-editor/upload` пишет входящий поток на диск по чанкам (`createWriteStream`), не собирая тело в памяти; лимит 8 ГиБ; имя очищается от путей и опасных символов; расширение проверяется по белому списку; временный файл удаляется при ошибке или отказе импорта.
- **История правок – данные проекта.** `history.json` хранит снимки `{title, cuts, settings, style}` (до 50); новая мутация очищает `future`; `undo`/`redo` не трогают транскрипт и файлы рендеров/кадров. `summary` проекта содержит только `title, duration, hasTranscript, cuts, lastRender`.
- **Безопасный запуск процессов.** ffmpeg/ffprobe и Python-сайдкар запускаются через `spawn` с массивом аргументов и таймаутом, без shell; сайдкар пишет UTF-8 JSON в stdout.
- **Кадрирование – окно со смещением.** `cropX`/`cropY` – проценты доступного хода (−50…50, 0 – центр); ffmpeg-фильтр `scale=W:H:force_original_aspect_ratio=increase:flags=lanczos,crop=W:H:(iw-W)*fx:(ih-H)*fy`, где `fx=0.5+cropX/100`, `fy=0.5+cropY/100`. Старые проекты без полей мигрируются в `cropX:0, cropY:0`.
- **Черновик масштабирует субтитры.** `draft:true` уменьшает кадр вдвое, поэтому `scaleStyleForDraft` уменьшает шрифт, `marginV` и обводку вдвое.
- **Устойчивость реестра.** `state.json` пишется атомарно; BOM и невалидные записи игнорируются, плагин загружается с пустым списком.

Подробные инварианты для разработчиков и агентов – в [AGENTS.md](../AGENTS.md).

## Тесты

- `tests/fixtures.ts` генерирует 4-секундный клип через реальный ffmpeg; тесты `ffmpeg`, `editor`, `tools`, `routes` пропускаются, если полной сборки нет.
- `tests/editor.test.ts`: импорт, SRT, suggest, add/remove, стиль, draft vertical burn (ASS с масштабированными метриками), SRT/ASS, кадры, второй landscape off, финальный рендер; кадрирование (сравнение PNG: горизонтальный сдвиг и вертикальный `cropY` на портретном исходнике), `previewPlan`, undo/redo, `updateCut`, rename/delete.
- `tests/tools.test.ts`: JSON-схемы 12 инструментов, per-project gate, гайды, выделение и end-to-end инструменты с реальным движком (update/undo/redo, crop, rename/delete, ошибки).
- `tests/routes.test.ts`: UI-команды, GET editor, HTTP Range через настоящий сервер (200/206/416), traversal→404, отсутствие редактора→500, поток `/video-editor/stream`, реальный POST `/video-editor/upload` (импорт, удаление загруженной копии, `400` на `.exe`).
- `tests/runtime.test.ts` (без сети): манифест моделей и проверка размеров, пороги `rawModelsReady`, приоритет управляемого ffmpeg и `ensureFfmpeg` без скачивания при готовом рантайме, статусы `not_installed`→`ready`, `ensureAsrRuntime` без сети для подготовленного каталога, разрешение провайдеров `cpu/auto/dml`.
- `tests/subtitles.test.ts`: реплики, переносы, SRT/ASS, цвета, стили форматов, ремаппинг.
- `tests/gate.test.ts`, `tests/service.test.ts`, `tests/registry.test.ts`, `tests/selection.test.ts`, `tests/commands.test.ts`, `tests/ffmpeg.test.ts` – гейтинг, сервис, реестр, выделение, команды и поиск ffmpeg.

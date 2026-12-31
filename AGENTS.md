# AGENTS.md

Руководство для агентов, работающих с репозиторием `dsh-video-editor`.

## Что это

Самостоятельный плагин DeepSeek Harness (`@madteacher/dsh-video-editor`, версия 0.2.0): локальный агент-first видеоредактор. Агент монтирует видео инструментами `video_*` в чате, а вкладка «Видео» в `conversation.view` показывает предпросмотр, таймлайн исходника, транскрипт, резы, настройки рендера и результат, даёт выделять диапазоны и отправлять их агенту. В левом меню DSH есть глобальная панель «Видео» для выбора открытого workspace и подключения редактора; включение также доступно командой `/video_editor enable`.

## Текущее состояние (31.12.2026)

Рабочий локальный пайплайн, не каркас:

- импорт видео по пути (`ffprobe`, исходник не копируется) и медиатека по workspace;
- транскрибация GigaAM-v4 из `madvoice` (сайдкар `python/gigaam_transcribe.py`, ONNX Runtime, cpu/dml/auto) и импорт `.srt`/`.json`/`.txt`;
- резы (`add`/`remove`/`clear`/`suggest`), `keepSegments`, пересчёт таймкодов слов и реплик;
- форматы `source`/`landscape`/`vertical`/`square`, центральное кадрирование, `draft` (полкадра и пропорционально уменьшенные метрики субтитров), субтитры `off`/`srt`/`burn` через ASS;
- рендер MP4 (libx264 + AAC, faststart, concat), PNG-кадры исходника/рендера;
- вкладка: импорт, «Распознать речь (GigaAM)», выбор проекта, предпросмотр через fetch→Blob URL (в `dsh-app://` прямой `<video src>` не имеет seekable), таймлайн исходника с резами и перемоткой по клику, клик по реплике, метки «Начало = t»/«Конец = t», «Вырезать диапазон», «Оставить только его», «Отправить агенту» (реальный `timeRange`), список/удаление/очистка резов, предложение по паузам, настройки и рендер, «Обновить»;
- HTTP-маршруты `projects`, `ui`, `editor`, `media` (Range 206/416, защита projectId).

## Runtime-зависимости и границы

- В репозитории нет импортов из `../video-editor`, `../harness-video-editor`. Старый Python-репозиторий `../video-editor` не изменять.
- По прямому указанию пользователя веса и Python-рантайм GigaAM берутся из checkout `madvoice` (по умолчанию соседний `../madvoice` или `~/Documents/GitHub/madvoice`, переопределяются `config.madvoicePath` и `config.pythonPath`). Это осознанная внешняя зависимость; альтернативы без неё нет, пока пользователь не попросит иначе.
- Код ASR-адаптера перенесён в репозиторий: `python/video_editor_asr/{__init__,mel,vad,gigaam,text}.py` (из `madvoice/video_edit/asr` и `split_token`), сайдкар — `python/gigaam_transcribe.py`. Он входит в `package.json#files` (`python`). Новые правки ASR делайте здесь и покрывайте тестами; не правьте `madvoice`.
- ffmpeg/ffprobe — внешняя системная зависимость (полная сборка с libx264, aac, ass). Поиск: конфиг → `DSH_VIDEO_EDITOR_FFMPEG`/`FFMPEG_PATH` → PATH → WinGet. Запуск только через `spawn` без shell.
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
5. **POST-маршруты только через `handler`.** `resource`-маршруты DSH отвечают только на GET/HEAD. `projects`, `ui`, `editor`, `media` регистрируются через `handler` с `auth: 'required'`.
6. **Выделение не будит агента.** `selection_set` вызывает `agent.inject(message)` без запуска хода; сообщение имеет `source.kind = 'video-editor'`, маркер `[video-editor selection]`, JSON до 8 КБ. `video_selection_get` читает durable-историю сессии, затем память процесса.
7. **Команда `/video_editor` — пользовательская.** Инструменты агента не меняют включение проекта. `recordInput: false`.
8. **Без `@deepseek-ai/*` в runtime.** Host и клиент типизируют DSH-контекст структурно; React берётся из загрузчика клиента (`require('react')`). Бандл клиента — один lazy-CJS `window.__ModuleLoader__.load({ id, factory(require) })`.
9. **Реестр устойчив к повреждению.** `state.json` пишется атомарно; BOM и невалидные записи игнорируются, плагин загружается с пустым списком.
10. **Тексты UI и промпта — на русском** (английский словарь в клиенте — для локали en). Не обещайте возможностей, которых нет.
11. **Глобальная панель не зависит от активной сессии.** `sidebar.panellist` (id `video-editor`, order 20) и `main` (key `video-editor`) регистрируются, пока активен плагин; список открытых проектов приходит из `useWorkspaces`. Не переносите панель в `conversation.view` и не привязывайте к `sessionId`.
12. **Исходники пользователя неприкосновенны.** Видео не копируется и не изменяется; все данные проектов — в `<dataDir>/editor/<workspaceId>/projects/<projectId>/`. `media`-маршрут проверяет projectId и не выходит за каталог проекта.
13. **Предпросмотр в `dsh-app://` — только через fetch→Blob URL.** Прямой `<video src="/video-editor/media...">` не имеет seekable-диапазонов; не откатывайте это на прямой src. Держите отзыв object URL.
14. **Черновик масштабирует субтитры.** `draft:true` уменьшает кадр вдвое, поэтому `scaleStyleForDraft` уменьшает шрифт, `marginV` и обводку вдвое (тесты ждут `Arial,25`, outline 2, margin 50 для стиля 50/4/100).
15. **Финальный рендер — только по явному согласию пользователя.** По умолчанию `draft:true`; не запускайте `draft:false` на реальных видео без согласия. После рендера проверяйте результат `video_frames {source:"output"}`.

## Проверка в живом DSH

Плагин установлен в профиль `desktop` как link на этот репозиторий (включён `include:video-editor`, workspace `video-editor`). После `npm.cmd run build`:

- host перезагружается через Plugin Manager: `set_plugin` для `include:video-editor` → `enabled: false`, затем `enabled: true`;
- клиентский бандл подхватывается HMR/перезагрузкой окна;
- проверьте `cordis_inspect`: слоты `sidebar.panellist` и `main`, `conversation.view` (вкладка только при включённом проекте), `Tool.listTools` (только у агента включённого проекта).

Живая проверка (31.12.2026):

- Импортирован 24-секундный клип лекции (1920×1080, 30 fps, h264/aac), проект `p-mybja2es-4a04`; `video_transcribe` через GigaAM-v4 на CPU: 32 слова, 6 реплик, ~6 с; субтитры автоматически переведены в `burn`.
- Вкладка: реальный предпросмотр, клик по реплике 0:09.8 перематывает (Blob URL), метки/«Вырезать диапазон» создают рез, «Отправить агенту» доставляет `timeRange` 0.936–2.097 в сессию, `video_selection_get` его возвращает.
- Черновик source 960×540: после реза 9.816–15.849 получено 0:18.0, кадры 1.3/6/11.5/16 с проверены — субтитры вшиты в 2 строки, удалённая реплика отсутствует. После `scaleStyleForDraft` шрифт уменьшен до 25 px.
- Вертикальный черновик: 540×960, 17.984 с; кадры проверены — центральное кадрирование и читаемые субтитры внизу.
- «Оставить только его» на 0.936–2.097: добавлены резы `[0,0.936]` и `[2.097,24]`, остался один сегмент 1.161 с; UI-рендер дал вертикальный черновик 0:01.2, предпросмотр показывает кадр с субтитром «Всем добрый день.».
- `video_state` подтверждает: 3 реза, один keep-сегмент, настройки `vertical/draft/burn`, последний рендер, 32 слова.
- Тесты: `npm.cmd run check` — 10 файлов, 49 тестов passed; интеграционный тест движка покрывает и `draft:false`.
- Финальный рендер в живом DSH не запускался (нет явного согласия); кадрирование ручное не проверялось (его нет).

Тестовый проект и его исходник (`%TEMP%\ve-live\lecture-24s.mp4`) оставлены для демонстрации; проект хранится в `C:\Users\MADTeacher\.dsh-video-editor\editor\d149d8fb-277d-4018-8037-aaaaa58b3269\projects\p-mybja2es-4a04`.

## Тесты

- `tests/fixtures.ts` генерирует 4-секундный клип через реальный ffmpeg; тесты `ffmpeg`, `editor`, `tools` (движок), `routes` (редактор) пропускаются, если полной сборки нет.
- `tests/editor.test.ts`: импорт, SRT, suggest, add/remove, стиль, draft vertical burn (ASS с масштабированными метриками), SRT/ASS, кадры, второй landscape off, финальный рендер.
- `tests/tools.test.ts`: JSON-схемы, per-project gate, гайды, выделение и end-to-end инструменты с реальным движком.
- `tests/routes.test.ts`: UI-команды (включая import/cut/render/transcribe), GET editor, HTTP Range через настоящий сервер (200/206/416), traversal→404, отсутствие редактора→500.
- `tests/subtitles.test.ts`: реплики, переносы, SRT/ASS, цвета, стили форматов, ремаппинг.

## Стиль работы с репозиторием

- Не коммитьте `dist/`, `node_modules/` и временные логи (в `.gitignore`); перед коммитом запускайте `npm.cmd run check`, `git diff --check`.
- Держите тесты рядом с изменениями: реестр, выделение, сервис, маршруты, инструменты, команды, gate, ffmpeg, субтитры, движок.
- Не редактируйте состояние плагина вручную в продакшене; для включения используйте панель «Видео», команду `/video_editor enable` или кнопку UI. Формат `state.json` и BOM-устойчивость сохраняйте.
- Старый Python-репозиторий `../video-editor` не изменяется в рамках работ над плагином. Не оставляйте в нём временные файлы.
- При правках `src/host/editor.ts` или `tools.ts` проверяйте, что `guide.ts` и этот файл не описывают несуществующих возможностей.

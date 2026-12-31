# AGENTS.md

Руководство для агентов, работающих с репозиторием `dsh-video-editor`.

## Что это

Самостоятельный плагин DeepSeek Harness (`@madteacher/dsh-video-editor`): агент-first видеоредактор, который ставит задачи в чате, а вкладка «Видео» в `conversation.view` нужна для проверки и точечных ручных действий. В левом меню DSH есть глобальная панель «Видео» для выбора открытого проекта и подключения к нему редактора; включение также доступно командой `/video_editor enable`.

Репозиторий не должен иметь runtime-зависимости от `../video-editor`, `../harness-video-editor` и `../madvoice`. Всё, что попадает сюда, должно быть перенесено и покрыто тестами внутри этого репозитория.

## Текущий этап

Этап 0 – каркас платформы. Уже есть: глобальная панель «Видео» в левом меню (`sidebar.panellist` + `main`) с выбором открытого workspace, per-project включение, вкладка, инструменты `video_state`, `video_guide`, `video_selection_get`, команда `/video_editor`, HTTP-маршруты и мост выделения. Монтажного пайплайна ещё нет; не описывайте его как готовый ни в UI, ни в промпте, ни в гайде.

## Команды

```powershell
npm.cmd install
npm.cmd run typecheck
npm.cmd run build
npm.cmd run test
npm.cmd run check
```

Используйте `npm.cmd` (PowerShell блокирует `npm.ps1`). В этом окружении нет `pnpm`.

## Инварианты, которые нельзя ломать

1. **Per-project гейтинг.** В проекте без включения у агента не должно быть инструментов `video_*`, промпт-секции и навыка `video-editor`; вкладки в `conversation.view` быть не должно. Включение привязано к DSH workspace через `workspaceRegistry.resolveBySession(sessionId)` и `defaultEnvironmentId`, а не к cwd сессии. Глобальная панель «Видео» сама по себе не даёт проекту инструментов: она лишь отправляет `workspace_enable` / `workspace_disable` по `workspaceId`, который Host проверяет через `workspaceRegistry.get`.
2. **Инструменты – только на скоупе агента.** `createVideoTools()` создаёт определения один раз; `AgentGate` регистрирует их через `agent.ctx.get('tools').register(...)`, когда проект включён, и снимает через возвращённые disposers при выключении/выгрузке. Не возвращайте глобальную регистрацию с deny-маской: она переживает перезагрузку плагина и может оставить инструменты скрытыми.
3. **Сервисы агента читаются через `ctx.get(name)`.** Прямое обращение `agent.ctx.skills` / `agent.ctx.systemPrompt` без объявленного inject бросает в Cordis `cannot get property ... without inject`.
4. **Состояние gate переживает перезагрузку.** Книга `AgentState` лежит в `globalThis` под `Symbol.for('@madteacher/dsh-video-editor/agent-gate-states')`; `AgentGate.dispose()` снимает всё, что плагин привязал к живым агентам, и вызывается эффектом плагина при выгрузке. Не заменяйте это обычным `Map` в экземпляре класса.
5. **POST-маршруты только через `handler`.** `resource`-маршруты DSH отвечают лишь на GET/HEAD и возвращают 405 на POST. Маршруты `/video-editor/projects` (GET) и `/video-editor/ui` (POST) регистрируются через `handler` с `auth: 'required'`.
6. **Выделение не будит агента.** `POST /video-editor/ui` с `selection_set` вызывает `agent.inject(message)` и не запускает новый ход; сообщение имеет `source.kind = 'video-editor'`, маркер `[video-editor selection]` и JSON-полезную нагрузку до 8 КБ. `video_selection_get` читает durable-историю сессии, затем память процесса.
7. **Команда `/video_editor` – пользовательская.** Инструменты агента не меняют включение проекта. `recordInput: false`.
8. **Без `@deepseek-ai/*` в runtime.** Host и клиент типизируют DSH-контекст структурно; React берётся из загрузчика клиента (`require('react')`). Бандл клиента – один lazy-CJS `window.__ModuleLoader__.load({ id, factory(require) })`.
9. **Реестр устойчив к повреждению.** `state.json` пишется атомарно; BOM и невалидные записи игнорируются, плагин загружается с пустым списком.
10. **Тексты UI и промпта – на русском** (английский словарь в клиенте – для локали en). Не обещайте возможностей, которых нет на текущем этапе.
11. **Глобальная панель не зависит от активной сессии.** `sidebar.panellist` (id `video-editor`, order 20) и `main` (key `video-editor`) регистрируются, пока активен плагин; список открытых проектов приходит из `useWorkspaces`. Не переносите эту панель в `conversation.view` и не привязывайте её к `sessionId`.

## Проверка в живом DSH

Плагин установлен в профиль `desktop` как link на этот репозиторий. После `npm.cmd run build`:

- host перезагружается через Plugin Manager: `set_plugin` для `include:video-editor` → `enabled: false`, затем `enabled: true` (либо через `plugin_manager`);
- клиентский бандл подхватывается HMR/перезагрузкой окна; при необходимости перезагрузите renderer (DevTools → `location.reload()`);
- проверьте `cordis_inspect`: `Slots.listSubTree` для `sidebar.panellist` и `main` (глобальная панель `video-editor`), для `conversation.view` (вкладка `video-editor` только при включённом проекте) и `Tool.listTools` (инструменты `video_*` только у агента включённого проекта).

Живая проверка этапа 0 (31.12.2026): вкладка «Видео» зарегистрирована в `conversation.view` (order 30); `video_state` и `video_guide` отвечают в проекте `video-editor`; кнопка «Отправить выделение агенту» доставила сообщение `[video-editor selection]` агенту, `video_selection_get` его прочитал; «Выключить для этого проекта» убрала вкладку и инструменты (`unknown tool "video_state"`); повторное включение вернуло их.

Живая проверка панели (31.12.2026): в левом меню появилась иконка «Видео»; страница показывает селектор из 11 открытых workspace, статус и список подключённых проектов; включение `flutter_basics` через кнопку добавило второй проект в `state.json` и `«Подключено проектов: 2»`, отключение из нижнего списка вернуло только `video-editor` и перевело фокус на селектор проекта; `video_state` текущего проекта продолжал работать.

## Стиль работы с репозиторием

- Не коммитьте `dist/` и `node_modules/` (они в `.gitignore`); перед коммитом запускайте `npm.cmd run check`.
- Держите тесты рядом с изменениями: реестр, выделение, сервис, маршруты, инструменты, команды, gate.
- Не редактируйте состояние плагина вручную в продакшене; для включения используйте панель «Видео» в левом меню, команду `/video_editor enable` или кнопку UI. Для отладки допустим `state.json` в каталоге данных, но его формат и BOM-устойчивость должны сохраняться.
- Старый Python-репозиторий `../video-editor` не изменяется в рамках работ над плагином.

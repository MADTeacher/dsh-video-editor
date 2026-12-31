/**
 * Client half of the Video Editor plugin (`@madteacher/dsh-video-editor`).
 *
 * What the live DSH Web UI does:
 *  - the global "Видео" sidebar panel enables the per-workspace editor;
 *  - a tab in `conversation.view` next to Chat/Trajectory, registered
 *    dynamically only while the active session's project (DSH workspace) is
 *    enabled in the Host registry;
 *  - same-origin authenticated HTTP calls to the Host plugin routes;
 *  - the editing tab: source/render preview (fetched as a Blob so seeking
 *    works under dsh-app://), source timeline, transcript cues, marks/cuts,
 *    keep-only, render settings, refresh/import/transcribe;
 *  - the selection bridge: "Отправить агенту" injects the selected time range
 *    into the agent context without waking an idle agent; the agent reads it
 *    with `video_selection_get`.
 *
 * The module is bundled by `scripts/build.mjs` into one lazy-CJS factory
 * understood by the DSH client loader; React comes from the loader's module
 * table (`require('react')`). No DSH Client package is imported at runtime.
 */
import React from 'react';
import type { ProjectRecord } from '../shared/contracts.js';

const NS = 'video-editor';
const PACKAGE_ID = '@madteacher/dsh-video-editor';
const TAB_ID = 'video-editor';
const TAB_ORDER = 30;
const PANEL_ORDER = 20;
const PROBE_ID = 'video-editor-probe';
const PROJECTS_URL = '/video-editor/projects';
const UI_URL = '/video-editor/ui';
const EDITOR_URL = '/video-editor/editor';
const STREAM_URL = '/video-editor/stream';
const UPLOAD_URL = '/video-editor/upload';

type Dict = Record<string, string>;

const DICT: { ru: Dict; en: Dict } = {
  ru: {
    tab: 'Видео',
    title: 'Видеоредактор',
    subtitle: 'Агент импортирует и монтирует видео в чате; вкладка — для проверки, выделения диапазона, резов и рендера.',
    enabledBadge: 'Включён для проекта',
    aboutTitle: 'Что уже работает',
    aboutBody: 'Каркас плагина подключён к чату: вкладка появляется только в этом проекте, а у агента есть инструменты видеоредактора.',
    toolState: 'video_state — состояние проекта и последнее выделение',
    toolGuide: 'video_guide — инструкции по работе с редактором',
    toolSelection: 'video_selection_get — выделение, отправленное из этой вкладки',
    pipelineNote: 'Монтажный пайплайн (транскрибация, резы, рилсы, субтитры, рендер) подключается следующими этапами.',
    projectTitle: 'Проект',
    projectName: 'Название',
    projectPath: 'Каталог',
    sendSelection: 'Отправить выделение агенту',
    sending: 'Отправка…',
    disableProject: 'Выключить для этого проекта',
    commandHint: 'Включить снова: выберите проект в панели «Видео» в левом меню или отправьте в чат команду /video_editor enable.',
    selectionSent: 'Выделение передано агенту. Он увидит его в следующем сообщении; если чат ждёт — напишите агенту задачу.',
    selectionFailed: 'Не удалось передать выделение',
    disableFailed: 'Не удалось выключить редактор',
    disabledNotice: 'Редактор выключен для проекта: вкладка сейчас закроется.',
    unknownError: 'неизвестная ошибка',
    noProject: 'Сессия не привязана к проекту DSH — редактор включается только для проектов (workspace).',
    panel: 'Видео',
    panelTitle: 'Видеоредактор',
    panelSubtitle: 'Подключите видеоредактор к проекту, открытому в Harness. Вкладка «Видео» рядом с Chat и инструменты агента появятся только в выбранном проекте.',
    panelConnectedCount: 'Подключено проектов',
    panelNoConnections: 'Проекты не подключены',
    panelLoading: 'Загрузка…',
    panelLoadErrorBadge: 'Плагин недоступен',
    panelProjectsLoading: 'Загружаю подключённые проекты…',
    panelLoadErrorTitle: 'Не удалось получить список подключённых проектов',
    panelConnectedUnavailable: 'Список подключённых проектов сейчас недоступен.',
    panelRetry: 'Повторить',
    panelStatusUnknown: 'Состояние неизвестно',
    panelProjectCard: 'Проект для видеоредактора',
    panelProjectIntro: 'Выберите уже открытый в Harness проект. В нём появится вкладка «Видео» рядом с Chat, а агент этого проекта получит инструменты видеоредактора.',
    panelNoWorkspacesTitle: 'В Harness нет открытых проектов',
    panelNoWorkspacesBody: 'Добавьте проект в левом меню Harness — он сразу появится в этом списке.',
    panelSelectLabel: 'Открытый проект',
    panelStatusEnabled: 'Вкладка подключена',
    panelStatusDisabled: 'Вкладка не подключена',
    panelEnable: 'Подключить вкладку «Видео»',
    panelDisable: 'Отключить видеоредактор',
    panelWorking: 'Применяю…',
    panelEnabledNotice: 'Вкладка «Видео» подключена к проекту',
    panelDisabledNotice: 'Вкладка «Видео» отключена от проекта',
    panelToggleFailed: 'Не удалось изменить подключение',
    panelConnectedTitle: 'Подключённые проекты',
    panelConnectedEmpty: 'Пока ни один проект не подключён.',
    panelSessions: 'Сессий в проекте',
    panelCommandHint: 'В чате проекта по-прежнему работают команды /video_editor enable, disable и status.',
    panelFootnote: 'Локальный пайплайн: импорт, транскрипция GigaAM, резка, субтитры, кадрирование и рендер через ffmpeg. Данные остаются на этой машине.',
    viewSubtitle: 'Агент импортирует и монтирует видео в чате; здесь — предпросмотр, выделение диапазона, резы, транскрипт и рендер.',
    refresh: 'Обновить',
    refreshDone: 'Состояние проекта обновлено.',
    refreshFailed: 'Не удалось обновить проект',
    loadingEditor: 'Загружаю проект видео…',
    loadErrorTitle: 'Не удалось загрузить проект видео',
    retry: 'Повторить',
    noVideoTitle: 'Видео в этом проекте ещё не импортировано',
    noVideoBody: 'Напишите агенту в чате: «Импортируй видео <путь к файлу>». После импорта здесь появятся предпросмотр, транскрипт и монтажные инструменты.',
    importLabel: 'Путь к видеофайлу на этой машине',
    importPlaceholder: 'C:\\...\\video.mp4 или путь относительно корня проекта',
    importAction: 'Импортировать',
    importing: 'Импортирую…',
    importEmpty: 'Укажите путь к видеофайлу.',
    importFailed: 'Не удалось импортировать видео',
    importDone: 'Видео импортировано.',
    projectLabel: 'Видео-проект',
    sourcePath: 'Исходный файл',
    withAudio: 'со звуком',
    noAudio: 'без звука',
    previewTitle: 'Предпросмотр',
    viewSource: 'Исходник',
    viewOutput: 'Рендер',
    outputUnavailable: 'Рендер ещё не создан',
    sourceTimelineHint: 'Курсор задаёт время исходного видео: отметьте начало и конец диапазона для резки или отправки агенту.',
    outputTimelineHint: 'Показан результат рендера: его таймлайн отличается от исходного. Для выделения и резки переключитесь на «Исходник».',
    videoError: 'Браузер не смог воспроизвести этот файл. Формат может не поддерживаться предпросмотром, но рендер через ffmpeg работает.',
    editTitle: 'Выделение и резка',
    markIn: 'Начало',
    markOut: 'Конец',
    rangeLabel: 'Диапазон',
    noMarks: 'не выбран',
    cutRange: 'Вырезать диапазон',
    keepOnly: 'Оставить только его',
    keepOnlyFull: 'Диапазон совпадает со всем видео — резы не нужны.',
    sendSelectionRange: 'Отправить агенту',
    clearMarks: 'Сбросить',
    marksInvalid: 'Начало должно быть раньше конца.',
    cutAdded: 'Диапазон добавлен в резы.',
    cutKept: 'Добавлены резы до и после диапазона: в монтаже останется только выбранный фрагмент.',
    cutFailed: 'Не удалось изменить резы',
    suggestCuts: 'Предложить по паузам',
    suggestDone: 'Резы по паузам добавлены — проверьте список.',
    suggestNone: 'Новых длинных пауз не найдено.',
    cutRemoved: 'Рез убран.',
    cutsCleared: 'Все резы очищены.',
    cutsLabel: 'Резы (удаляются из видео)',
    noCuts: 'Рез нет — в рендер попадёт всё видео.',
    clearCuts: 'Очистить резы',
    removeCut: 'Убрать рез',
    keepSummary: 'Останется фрагментов',
    transcriptTitle: 'Транскрипт',
    transcriptEmpty: 'Транскрипта ещё нет. Попросите агента: «Распознай речь в видео» — он запустит GigaAM локально.',
    transcribe: 'Распознать речь (GigaAM)',
    transcribing: 'Распознаю речь…',
    transcribeDone: 'Транскрипт готов.',
    transcribeFailed: 'Не удалось распознать речь',
    loadingPreview: 'Загружаю предпросмотр…',
    retryPreview: 'Повторить',
    timelineLabel: 'Таймлайн исходника: нажмите, чтобы перейти к моменту',
    uploadButton: 'Загрузить файл с компьютера',
    uploading: 'Загружаю…',
    uploadProgress: 'Загрузка файла: {n}%',
    uploadDone: 'Файл загружен и импортирован.',
    uploadFailed: 'Не удалось загрузить видео',
    uploadNetworkError: 'сетевая ошибка при загрузке',
    uploadHint: 'Файл передаётся в локальный DSH по частям и сохраняется в каталог данных плагина.',
    renameProject: 'Переименовать',
    renameLabel: 'Новое название видео-проекта',
    renameSave: 'Сохранить название',
    renameCancel: 'Отмена',
    renameDone: 'Проект переименован.',
    renameFailed: 'Не удалось переименовать проект',
    deleteProject: 'Удалить проект',
    deleteConfirm: 'Нажмите ещё раз: удалить проект и его рендеры',
    deleteDone: 'Видео-проект удалён. Исходный файл сохранён.',
    deleteFailed: 'Не удалось удалить проект',
    undo: 'Отменить',
    redo: 'Повторить',
    undoDone: 'Последняя правка отменена.',
    redoDone: 'Правка повторена.',
    undoFailed: 'Не удалось отменить правку',
    redoFailed: 'Не удалось повторить правку',
    historyHint: 'История правок: резы, настройки, стиль, кадрирование и название проекта.',
    cropTitle: 'Кадрирование окна',
    cropX: 'По горизонтали',
    cropY: 'По вертикали',
    cropCenter: 'Вернуть центр',
    cropApply: 'Применить кадрирование',
    cropSaved: 'Кадрирование сохранено. Оно применится при рендере.',
    cropFailed: 'Не удалось применить кадрирование',
    cropUnavailable: 'Для формата «Как в исходнике» смещение окна не нужно: кадр не обрезается.',
    trackVideo: 'Видео',
    trackCuts: 'Резы',
    trackSubs: 'Субтитры',
    timelineDragHint: 'Тяните блок реза или его края мышью; клик по дорожке перематывает исходник. Изменения обратимы кнопкой «Отменить».',
    cutUpdated: 'Рез изменён.',
    cutUpdateFailed: 'Не удалось изменить рез',
    subtitleTrackEmpty: 'Субтитров пока нет',
    streamBadge: 'Потоковый предпросмотр (ffmpeg → MSE), память не растёт на весь файл',
    blobBadge: 'Резервный предпросмотр: файл загружен в память',
    streamUnavailableHint: 'MSE недоступен для этого кодека — используется запасной режим.',
    runtimeReady: 'Локальный рантайм готов: ffmpeg и распознавание GigaAM (CPU). Интернет для работы не нужен.',
    runtimeFirstRun: 'Первый запуск на этой машине: плагин сам скачает ffmpeg, Python и модели GigaAM (~1,2 ГБ). Это разовая подготовка, прогресс — в журнале {file}.',
    runtimeProvisioning: 'Идёт разовая подготовка распознавания (Python, ONNX Runtime и модели GigaAM, ~1,2 ГБ)… Это может занять несколько минут; состояние обновится автоматически. Журнал: {file}',
    runtimeAsrNotInstalled: 'Распознавание GigaAM ещё не подготовлено: при первом запуске «Распознать речь» плагин сам скачает Python и модели (~1,2 ГБ). Журнал: {file}',
    runtimeAsrError: 'Подготовка распознавания не удалась: {error} Журнал: {file}',
    runtimeFfmpegMissing: 'ffmpeg ещё не готов: он будет скачан автоматически при первом импорте или рендере (~170 МБ).',
    wordsCount: 'слов',
    transcriptClickHint: 'Нажмите на реплику, чтобы перейти к этому моменту в исходнике.',
    fullText: 'Весь текст',
    renderTitle: 'Рендер',
    formatLabel: 'Формат',
    formatSource: 'Как в исходнике',
    formatLandscape: 'Горизонтальный 16:9',
    formatVertical: 'Вертикальный 9:16 (рилс)',
    formatSquare: 'Квадратный 1:1',
    draftLabel: 'Черновик (быстрее, половина размера)',
    subtitlesLabel: 'Субтитры',
    subsOff: 'Без субтитров',
    subsSrt: 'Отдельный SRT',
    subsBurn: 'Вшить в видео',
    burnNeedTranscript: 'Для вшитых субтитров нужен транскрипт.',
    renderDraft: 'Рендерить черновик',
    renderFinal: 'Рендерить финально',
    rendering: 'Рендерю…',
    renderFailed: 'Не удалось отрендерить',
    renderDone: 'Рендер готов',
    lastRenderTitle: 'Последний рендер',
    noRender: 'Рендер ещё не создан.',
    openOutput: 'Показать результат',
    finalBadge: 'финал',
    draftBadge: 'черновик',
    styleInfo: 'Стиль субтитров',
    styleDefault: 'по умолчанию',
    working: 'Выполняю…',
  },
  en: {
    tab: 'Video',
    title: 'Video editor',
    subtitle: 'The agent imports and edits video from chat; this tab is for preview, range selection, cuts and rendering.',
    enabledBadge: 'Enabled for this project',
    aboutTitle: 'What works now',
    aboutBody: 'The plugin scaffold is wired into chat: the tab appears only in this project, and the agent has the video editor tools.',
    toolState: 'video_state — project state and the latest selection',
    toolGuide: 'video_guide — instructions for working with the editor',
    toolSelection: 'video_selection_get — the selection sent from this tab',
    pipelineNote: 'The editing pipeline (transcription, cuts, reels, subtitles, rendering) arrives in the next stages.',
    projectTitle: 'Project',
    projectName: 'Name',
    projectPath: 'Directory',
    sendSelection: 'Send selection to agent',
    sending: 'Sending…',
    disableProject: 'Disable for this project',
    commandHint: 'Enable again: select the project in the Video panel in the left sidebar or send /video_editor enable in chat.',
    selectionSent: 'Selection sent to the agent. It will see it on its next message; if the chat is idle, send the agent a task.',
    selectionFailed: 'Could not send the selection',
    disableFailed: 'Could not disable the editor',
    disabledNotice: 'The editor is disabled for this project; the tab is closing.',
    unknownError: 'unknown error',
    noProject: 'This session is not attached to a DSH project — the editor can be enabled for projects (workspaces) only.',
    panel: 'Video',
    panelTitle: 'Video editor',
    panelSubtitle: 'Connect the video editor to a project open in Harness. The Video tab beside Chat and the agent tools appear only in the selected project.',
    panelConnectedCount: 'Connected projects',
    panelNoConnections: 'No projects connected',
    panelLoading: 'Loading…',
    panelLoadErrorBadge: 'Plugin unavailable',
    panelProjectsLoading: 'Loading connected projects…',
    panelLoadErrorTitle: 'Could not load the connected projects',
    panelConnectedUnavailable: 'The connected projects list is unavailable right now.',
    panelRetry: 'Retry',
    panelStatusUnknown: 'Status unknown',
    panelProjectCard: 'Project for the video editor',
    panelProjectIntro: 'Choose a project that is already open in Harness. It gets the Video tab beside Chat, and its agent gets the video editor tools.',
    panelNoWorkspacesTitle: 'No open projects in Harness',
    panelNoWorkspacesBody: 'Add a project in the left Harness sidebar — it will appear in this list right away.',
    panelSelectLabel: 'Open project',
    panelStatusEnabled: 'Tab connected',
    panelStatusDisabled: 'Tab not connected',
    panelEnable: 'Connect the Video tab',
    panelDisable: 'Disconnect the video editor',
    panelWorking: 'Applying…',
    panelEnabledNotice: 'The Video tab is connected to project',
    panelDisabledNotice: 'The Video tab is disconnected from project',
    panelToggleFailed: 'Could not change the connection',
    panelConnectedTitle: 'Connected projects',
    panelConnectedEmpty: 'No project is connected yet.',
    panelSessions: 'Sessions in project',
    panelCommandHint: 'The /video_editor enable, disable and status commands still work in the project chat.',
    panelFootnote: 'Local pipeline: import, GigaAM transcription, cuts, subtitles, framing and ffmpeg rendering. Data stays on this machine.',
    viewSubtitle: 'The agent imports and edits video in chat; preview, range selection, cuts, transcript and rendering live here.',
    refresh: 'Refresh',
    refreshDone: 'Project state refreshed.',
    refreshFailed: 'Could not refresh the project',
    loadingEditor: 'Loading the video project…',
    loadErrorTitle: 'Could not load the video project',
    retry: 'Retry',
    noVideoTitle: 'No video has been imported into this project yet',
    noVideoBody: 'Tell the agent in chat: “Import the video <file path>”. Preview, transcript and editing tools will appear here after import.',
    importLabel: 'Path to a video file on this machine',
    importPlaceholder: 'C:\\...\\video.mp4 or a path relative to the project root',
    importAction: 'Import',
    importing: 'Importing…',
    importEmpty: 'Enter a path to a video file.',
    importFailed: 'Could not import the video',
    importDone: 'Video imported.',
    projectLabel: 'Video project',
    sourcePath: 'Source file',
    withAudio: 'with audio',
    noAudio: 'no audio',
    previewTitle: 'Preview',
    viewSource: 'Source',
    viewOutput: 'Render',
    outputUnavailable: 'No render yet',
    sourceTimelineHint: 'The cursor follows the source timeline: mark the start and end of a range to cut it or send it to the agent.',
    outputTimelineHint: 'The rendered result is shown: its timeline differs from the source. Switch to Source to select or cut ranges.',
    videoError: 'The browser could not play this file. Preview may not support the format, while ffmpeg rendering still works.',
    editTitle: 'Selection and cuts',
    markIn: 'Start',
    markOut: 'End',
    rangeLabel: 'Range',
    noMarks: 'not selected',
    cutRange: 'Cut range',
    keepOnly: 'Keep only it',
    keepOnlyFull: 'The range is the whole video — no cuts are needed.',
    sendSelectionRange: 'Send to agent',
    clearMarks: 'Reset',
    marksInvalid: 'The start must be earlier than the end.',
    cutAdded: 'Range added to cuts.',
    cutKept: 'Cuts before and after the range added: only the selected fragment will remain.',
    cutFailed: 'Could not change cuts',
    suggestCuts: 'Suggest from pauses',
    suggestDone: 'Pause-based cuts added — review the list.',
    suggestNone: 'No new long pauses found.',
    cutRemoved: 'Cut removed.',
    cutsCleared: 'All cuts cleared.',
    cutsLabel: 'Cuts (removed from the video)',
    noCuts: 'No cuts — the whole video will be rendered.',
    clearCuts: 'Clear cuts',
    removeCut: 'Remove cut',
    keepSummary: 'Fragments remaining',
    transcriptTitle: 'Transcript',
    transcriptEmpty: 'No transcript yet. Ask the agent: “Transcribe the speech in the video” — it runs GigaAM locally.',
    transcribe: 'Transcribe speech (GigaAM)',
    transcribing: 'Transcribing…',
    transcribeDone: 'Transcript is ready.',
    transcribeFailed: 'Could not transcribe the speech',
    loadingPreview: 'Loading preview…',
    retryPreview: 'Retry',
    timelineLabel: 'Source timeline: click to seek',
    uploadButton: 'Upload a file from this computer',
    uploading: 'Uploading…',
    uploadProgress: 'Uploading: {n}%',
    uploadDone: 'The file was uploaded and imported.',
    uploadFailed: 'Could not upload the video',
    uploadNetworkError: 'network error while uploading',
    uploadHint: 'The file is streamed to the local DSH in chunks and stored in the plugin data directory.',
    renameProject: 'Rename',
    renameLabel: 'New video project name',
    renameSave: 'Save name',
    renameCancel: 'Cancel',
    renameDone: 'Project renamed.',
    renameFailed: 'Could not rename the project',
    deleteProject: 'Delete project',
    deleteConfirm: 'Click again to delete the project and its renders',
    deleteDone: 'Video project deleted. The source file is kept.',
    deleteFailed: 'Could not delete the project',
    undo: 'Undo',
    redo: 'Redo',
    undoDone: 'Last edit undone.',
    redoDone: 'Edit redone.',
    undoFailed: 'Could not undo the edit',
    redoFailed: 'Could not redo the edit',
    historyHint: 'Edit history: cuts, settings, style, crop and project title.',
    cropTitle: 'Crop window',
    cropX: 'Horizontal',
    cropY: 'Vertical',
    cropCenter: 'Reset to center',
    cropApply: 'Apply crop',
    cropSaved: 'Crop saved. It will be applied on render.',
    cropFailed: 'Could not apply crop',
    cropUnavailable: 'The source format is not cropped, so crop offsets are not needed.',
    trackVideo: 'Video',
    trackCuts: 'Cuts',
    trackSubs: 'Subtitles',
    timelineDragHint: 'Drag a cut block or its edges; clicking a track seeks the source. Changes can be undone.',
    cutUpdated: 'Cut changed.',
    cutUpdateFailed: 'Could not change the cut',
    subtitleTrackEmpty: 'No subtitles yet',
    streamBadge: 'Streaming preview (ffmpeg → MSE), memory is not growing to the whole file',
    blobBadge: 'Fallback preview: the file was loaded into memory',
    streamUnavailableHint: 'MSE is unavailable for this codec; using fallback mode.',
    runtimeReady: 'Local runtime is ready: ffmpeg and GigaAM transcription (CPU). No internet is needed while working.',
    runtimeFirstRun: 'First run on this machine: the plugin downloads ffmpeg, Python and GigaAM models itself (~1.2 GB). This is a one-time setup; progress is in {file}.',
    runtimeProvisioning: 'One-time transcription setup is running (Python, ONNX Runtime and GigaAM models, ~1.2 GB)… This may take a few minutes; the state refreshes automatically. Log: {file}',
    runtimeAsrNotInstalled: 'GigaAM transcription is not prepared yet: on the first “Transcribe” the plugin downloads Python and models itself (~1.2 GB). Log: {file}',
    runtimeAsrError: 'Transcription setup failed: {error} Log: {file}',
    runtimeFfmpegMissing: 'ffmpeg is not ready yet: it will be downloaded automatically on the first import or render (~170 MB).',
    wordsCount: 'words',
    transcriptClickHint: 'Click a cue to jump to that moment in the source.',
    fullText: 'Full text',
    renderTitle: 'Render',
    formatLabel: 'Format',
    formatSource: 'Same as source',
    formatLandscape: 'Landscape 16:9',
    formatVertical: 'Vertical 9:16 (reel)',
    formatSquare: 'Square 1:1',
    draftLabel: 'Draft (faster, half size)',
    subtitlesLabel: 'Subtitles',
    subsOff: 'No subtitles',
    subsSrt: 'Separate SRT',
    subsBurn: 'Burn into video',
    burnNeedTranscript: 'Burned subtitles need a transcript.',
    renderDraft: 'Render draft',
    renderFinal: 'Render final',
    rendering: 'Rendering…',
    renderFailed: 'Could not render',
    renderDone: 'Render is ready',
    lastRenderTitle: 'Latest render',
    noRender: 'No render yet.',
    openOutput: 'Show result',
    finalBadge: 'final',
    draftBadge: 'draft',
    styleInfo: 'Subtitle style',
    styleDefault: 'default',
    working: 'Working…',
  },
};

type LocaleServiceLike = {
  register?: (...args: unknown[]) => (() => void) | void;
  getSnapshot?: () => unknown;
  getLocale?: () => unknown;
};

function localeIdOf(snapshot: unknown): string {
  if (typeof snapshot === 'string') return snapshot;
  if (typeof snapshot === 'object' && snapshot !== null) {
    const rec = snapshot as Record<string, unknown>;
    for (const key of ['id', 'locale', 'language', 'current']) {
      const value = rec[key];
      if (typeof value === 'string' && value !== '') return value;
    }
  }
  return 'ru';
}

function createTranslator(locale: LocaleServiceLike | null): (key: string) => string {
  const current = (): string => {
    try {
      const snapshot = typeof locale?.getSnapshot === 'function' ? locale.getSnapshot() : locale?.getLocale?.();
      const id = localeIdOf(snapshot);
      return id.toLowerCase().startsWith('en') ? 'en' : 'ru';
    } catch {
      return 'ru';
    }
  };
  return (key: string): string => {
    const lang = current();
    const table: Record<string, Dict> = { ru: DICT.ru, en: DICT.en };
    return table[lang]?.[key] ?? DICT.ru[key] ?? key;
  };
}

interface ActiveInfo {
  readonly sessionId: string;
  readonly workspaceId: string | null;
  readonly path: string;
  readonly title: string;
}

interface UiEnvelope {
  readonly ok?: boolean;
  readonly error?: { readonly code?: string; readonly message?: string };
  readonly [key: string]: unknown;
}

interface ProjectsState {
  readonly projects: readonly ProjectRecord[];
  readonly status: 'loading' | 'ready' | 'error';
  readonly error: string;
}

interface EditorCue {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

interface EditorMedia {
  readonly duration: number;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly hasAudio: boolean;
  readonly videoCodec: string;
  readonly audioCodec: string | null;
  readonly size: number;
}

interface EditorCut {
  readonly id: string;
  readonly start: number;
  readonly end: number;
  readonly why: string;
}

interface EditorKeepSegment {
  readonly start: number;
  readonly end: number;
}

interface EditorSubtitleStyle {
  readonly fontName: string;
  readonly fontSize: number;
  readonly marginV: number;
  readonly outline: number;
  readonly textColor: string;
  readonly outlineColor: string;
  readonly bold: boolean;
}

interface EditorSettings {
  readonly format: 'source' | 'landscape' | 'vertical' | 'square';
  readonly draft: boolean;
  readonly subtitles: 'off' | 'burn' | 'srt';
  readonly cropX?: number;
  readonly cropY?: number;
}

interface EditorRender {
  readonly id: string;
  readonly absolutePath: string;
  readonly relativePath: string;
  readonly createdAt: string;
  readonly format: string;
  readonly draft: boolean;
  readonly subtitles: string;
  readonly width: number;
  readonly height: number;
  readonly duration: number;
  readonly size: number;
  readonly cuts: number;
}

interface EditorProject {
  readonly id: string;
  readonly workspaceId: string;
  readonly title: string;
  readonly sourcePath: string;
  readonly media: EditorMedia;
  readonly transcript: {
    readonly lang: string;
    readonly source: string;
    readonly createdAt: string;
    readonly wordsCount: number;
    readonly text: string;
    readonly cues: readonly EditorCue[];
  } | null;
  readonly cuts: readonly EditorCut[];
  readonly style: EditorSubtitleStyle | null;
  readonly settings: EditorSettings;
  readonly lastRender: EditorRender | null;
  readonly keepSegments: readonly EditorKeepSegment[];
  readonly outputDuration: number;
}

interface EditorSummary {
  readonly id: string;
  readonly title: string;
  readonly duration: number;
  readonly updatedAt: string;
  readonly hasTranscript: boolean;
  readonly cuts: number;
  readonly lastRender: EditorRender | null;
}

interface EditorState {
  readonly workspaceId: string;
  readonly activeProjectId: string | null;
  readonly projects: readonly EditorSummary[];
  readonly project: EditorProject | null;
  readonly history?: { readonly undoCount: number; readonly redoCount: number };
  readonly runtime?: {
    readonly ffmpeg: 'ready' | 'missing';
    readonly asr: {
      readonly state: 'not_installed' | 'provisioning' | 'ready' | 'error';
      readonly provider: string;
      readonly stage?: string;
      readonly error?: string;
      readonly logFile: string;
    };
  };
}

interface EditorEnvelope extends UiEnvelope {
  readonly editor?: EditorState;
  readonly render?: EditorRender;
}

interface Bridge {
  setView(component: React.ComponentType<Record<string, unknown>>): void;
  start(): void;
  dispose(): void;
  report(token: symbol, info: ActiveInfo): void;
  unreport(token: symbol): void;
  sendSelection(sessionId: string, selection: Record<string, unknown>): Promise<UiEnvelope>;
  disableProject(sessionId: string): Promise<UiEnvelope>;
  enableWorkspace(workspaceId: string): Promise<UiEnvelope>;
  disableWorkspace(workspaceId: string): Promise<UiEnvelope>;
  getEditor(workspaceId: string, projectId: string): Promise<EditorEnvelope>;
  editorCommand(workspaceId: string, projectId: string, command: string, args: Record<string, unknown>): Promise<EditorEnvelope>;
  uploadVideo(workspaceId: string, file: File, onProgress: (percent: number) => void): Promise<EditorEnvelope>;
  subscribe(listener: () => void): () => void;
  getProjectState(): ProjectsState;
  refreshProjects(): Promise<void>;
}

interface SlotsLike {
  inject(key: string, callback: () => unknown): () => void;
  register(options: Record<string, unknown>, component: React.ComponentType<Record<string, unknown>>): () => void;
}

function createBridge(slots: SlotsLike, t: (key: string) => string): Bridge {
  const probes = new Map<symbol, ActiveInfo>();
  const listeners = new Set<() => void>();
  let enabledIds = new Set<string>();
  let projectsState: ProjectsState = { projects: [], status: 'loading', error: '' };
  let projectsKey = '[]';
  let viewComponent: React.ComponentType<Record<string, unknown>> | null = null;
  let disposeView: (() => void) | null = null;
  let disposed = false;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let clearTimer: ReturnType<typeof setTimeout> | null = null;
  let refreshSeq = 0;

  const notify = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // A single unmounted subscriber must not stop the rest from updating.
      }
    }
  };

  const setProjectsState = (
    next: readonly ProjectRecord[],
    status: ProjectsState['status'],
    error: string,
  ): void => {
    const key = JSON.stringify(next);
    enabledIds = new Set(next.map((project) => project.workspaceId));
    if (key === projectsKey && status === projectsState.status && error === projectsState.error) return;
    projectsKey = key;
    projectsState = { projects: next, status, error };
    notify();
  };

  const latest = (): ActiveInfo | null => {
    let last: ActiveInfo | null = null;
    for (const info of probes.values()) last = info;
    return last;
  };

  const sync = (): void => {
    const active = latest();
    const shouldShow =
      !disposed &&
      viewComponent !== null &&
      active !== null &&
      active.workspaceId !== null &&
      enabledIds.has(active.workspaceId);
    if (shouldShow && disposeView === null) {
      try {
        const component = viewComponent as React.ComponentType<Record<string, unknown>>;
        disposeView = slots.inject('conversation.view', () =>
          slots.register(
            {
              name: 'conversation.view',
              id: TAB_ID,
              order: TAB_ORDER,
              label: () => t('tab'),
            },
            component,
          ),
        );
      } catch (error) {
        console.warn(`[${PACKAGE_ID}] cannot register conversation.view:`, error);
      }
    } else if (!shouldShow && disposeView !== null) {
      const dispose = disposeView;
      disposeView = null;
      try {
        dispose();
      } catch {
        // slot collapse already disposed the registration
      }
    }
  };

  const refreshProjects = async (): Promise<void> => {
    if (disposed) return;
    const seq = ++refreshSeq;
    try {
      const response = await fetch(PROJECTS_URL, {
        method: 'GET',
        credentials: 'same-origin',
        headers: { accept: 'application/json' },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = (await response.json()) as {
        ok?: boolean;
        projects?: unknown;
        error?: { message?: unknown };
      };
      if (disposed || seq !== refreshSeq) return;
      if (!body || body.ok !== true || !Array.isArray(body.projects)) {
        const detail = typeof body?.error?.message === 'string' ? body.error.message : 'некорректный ответ Host';
        throw new Error(detail);
      }
      const next: ProjectRecord[] = [];
      for (const item of body.projects as Array<Record<string, unknown>>) {
        if (item === null || typeof item !== 'object' || typeof item.workspaceId !== 'string' || item.workspaceId === '') continue;
        next.push({
          workspaceId: item.workspaceId,
          title: typeof item.title === 'string' ? item.title : '',
          path: typeof item.path === 'string' ? item.path : '',
          enabledAt: typeof item.enabledAt === 'string' ? item.enabledAt : '',
        });
      }
      setProjectsState(next, 'ready', '');
      sync();
    } catch (error) {
      if (disposed || seq !== refreshSeq) return;
      // Keep the last known list, but never present it as fresh after a failure.
      setProjectsState(projectsState.projects, 'error', error instanceof Error ? error.message : String(error));
    }
  };

  const postUi = async (payload: Record<string, unknown>): Promise<UiEnvelope> => {
    const response = await fetch(UI_URL, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(payload),
    });
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (typeof body === 'object' && body !== null) return body as UiEnvelope;
    return { ok: false, error: { message: `HTTP ${response.status}` } };
  };

  const getEditor = async (workspaceId: string, projectId: string): Promise<EditorEnvelope> => {
    const query = new URLSearchParams({ workspaceId });
    if (projectId !== '') query.set('projectId', projectId);
    const response = await fetch(`${EDITOR_URL}?${query.toString()}`, {
      method: 'GET',
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
    });
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (typeof body === 'object' && body !== null) return body as EditorEnvelope;
    return { ok: false, error: { message: `HTTP ${response.status}` } };
  };

  return {
    setView(component) {
      viewComponent = component;
      sync();
    },
    start() {
      disposed = false;
      void refreshProjects();
      pollTimer = setInterval(() => {
        void refreshProjects();
      }, 1500);
    },
    dispose() {
      disposed = true;
      if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (clearTimer !== null) {
        clearTimeout(clearTimer);
        clearTimer = null;
      }
      probes.clear();
      sync();
    },
    report(token, info) {
      if (disposed) return;
      probes.delete(token);
      probes.set(token, info);
      if (clearTimer !== null) {
        clearTimeout(clearTimer);
        clearTimer = null;
      }
      // Enablement may have changed since the last poll: refresh in the same tick.
      void refreshProjects();
      sync();
    },
    unreport(token) {
      probes.delete(token);
      if (probes.size > 0) {
        sync();
        return;
      }
      // Switching sessions unmounts the old probe before the new one mounts:
      // delay the collapse so the tab does not flicker, and cancel if a new
      // probe reports in the meantime.
      if (clearTimer !== null) clearTimeout(clearTimer);
      clearTimer = setTimeout(() => {
        clearTimer = null;
        if (probes.size === 0) sync();
      }, 120);
    },
    async sendSelection(sessionId, selection) {
      return postUi({ command: 'selection_set', args: { selection }, sessionId });
    },
    async disableProject(sessionId) {
      const envelope = await postUi({ command: 'project_disable', args: {}, sessionId });
      await refreshProjects();
      return envelope;
    },
    async enableWorkspace(workspaceId) {
      const envelope = await postUi({ command: 'workspace_enable', workspaceId });
      await refreshProjects();
      return envelope;
    },
    async disableWorkspace(workspaceId) {
      const envelope = await postUi({ command: 'workspace_disable', workspaceId });
      await refreshProjects();
      return envelope;
    },
    async getEditor(workspaceId, projectId) {
      return getEditor(workspaceId, projectId);
    },
    async editorCommand(workspaceId, projectId, command, args) {
      return (await postUi({ command, workspaceId, ...(projectId !== '' ? { projectId } : {}), args })) as EditorEnvelope;
    },
    uploadVideo(workspaceId, file, onProgress) {
      return new Promise<EditorEnvelope>((resolve) => {
        const query = new URLSearchParams({ workspaceId, name: file.name });
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `${UPLOAD_URL}?${query.toString()}`);
        xhr.setRequestHeader('content-type', 'application/octet-stream');
        xhr.setRequestHeader('accept', 'application/json');
        xhr.responseType = 'json';
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable && event.total > 0) onProgress(Math.round((event.loaded / event.total) * 100));
        };
        xhr.onerror = () => resolve({ ok: false, error: { message: t('uploadNetworkError') } });
        xhr.onload = () => {
          const body = xhr.response as EditorEnvelope | null;
          if (body !== null && typeof body === 'object') resolve(body);
          else resolve({ ok: false, error: { message: `HTTP ${xhr.status}` } });
        };
        xhr.send(file);
      });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getProjectState() {
      return projectsState;
    },
    refreshProjects,
  };
}

function makeProbe(bridge: Bridge): React.ComponentType<Record<string, unknown>> {
  return function VideoEditorProbe(props: Record<string, unknown>): null {
    const sessionId = typeof props.sessionId === 'string' ? props.sessionId : '';
    const useWorkspaces = props.useWorkspaces as ((selector: (snapshot: unknown) => string) => string) | undefined;
    const packed =
      typeof useWorkspaces === 'function'
        ? useWorkspaces((snapshot: unknown): string => {
            const items =
              typeof snapshot === 'object' && snapshot !== null
                ? ((snapshot as { items?: unknown }).items as Array<Record<string, unknown>> | undefined)
                : undefined;
            if (!Array.isArray(items)) return '';
            for (const item of items) {
              if (item !== null && typeof item === 'object' && Array.isArray(item.sessionIds) && item.sessionIds.includes(sessionId)) {
                const workspaceId = typeof item.workspaceId === 'string' ? item.workspaceId : '';
                const path = typeof item.path === 'string' ? item.path : '';
                const title = typeof item.title === 'string' ? item.title : '';
                return `${workspaceId}\u0000${path}\u0000${title}`;
              }
            }
            return '';
          })
        : '';
    const parts = typeof packed === 'string' && packed !== '' ? packed.split('\u0000') : [];
    const workspaceId = parts.length === 3 && parts[0] !== '' ? parts[0] : null;
    const path = parts.length === 3 ? parts[1] : '';
    const title = parts.length === 3 ? parts[2] : '';

    const tokenRef = React.useRef<symbol | null>(null);
    if (tokenRef.current === null) tokenRef.current = Symbol('video-editor-probe');

    React.useEffect(() => {
      if (tokenRef.current === null) return;
      bridge.report(tokenRef.current, { sessionId, workspaceId, path, title });
    }, [bridge, sessionId, workspaceId, path, title]);

    React.useEffect(() => {
      const token = tokenRef.current;
      return () => {
        if (token !== null) bridge.unreport(token);
      };
    }, [bridge]);

    return null;
  };
}

interface WorkspaceItem {
  readonly workspaceId: string;
  readonly title: string;
  readonly path: string;
  readonly sessionCount: number;
}

function projectTitle(value: unknown, path: string, workspaceId: string): string {
  if (typeof value === 'string' && value !== '') return value;
  if (path !== '') {
    const parts = path.split(/[\\/]/).filter(Boolean);
    const last = parts[parts.length - 1];
    if (last !== undefined && last !== '') return last;
  }
  return workspaceId;
}

/** The selector returns a primitive string, so React can compare snapshots by value. */
function workspacesForSnapshot(snapshot: unknown): string {
  const items =
    typeof snapshot === 'object' && snapshot !== null
      ? ((snapshot as { items?: unknown }).items as unknown[] | undefined)
      : undefined;
  if (!Array.isArray(items)) return '[]';
  const result: WorkspaceItem[] = [];
  for (const entry of items) {
    if (entry === null || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const workspaceId = typeof rec.workspaceId === 'string' ? rec.workspaceId : '';
    if (workspaceId === '') continue;
    const path = typeof rec.path === 'string' ? rec.path : '';
    result.push({
      workspaceId,
      path,
      title: projectTitle(rec.title, path, workspaceId),
      sessionCount: Array.isArray(rec.sessionIds) ? rec.sessionIds.length : 0,
    });
  }
  return JSON.stringify(result);
}

function parseWorkspaceItems(packed: string): WorkspaceItem[] {
  try {
    const raw = JSON.parse(packed) as unknown;
    if (!Array.isArray(raw)) return [];
    const result: WorkspaceItem[] = [];
    for (const entry of raw) {
      if (entry === null || typeof entry !== 'object') continue;
      const rec = entry as Record<string, unknown>;
      if (typeof rec.workspaceId !== 'string' || rec.workspaceId === '') continue;
      result.push({
        workspaceId: rec.workspaceId,
        title: typeof rec.title === 'string' && rec.title !== '' ? rec.title : rec.workspaceId,
        path: typeof rec.path === 'string' ? rec.path : '',
        sessionCount: typeof rec.sessionCount === 'number' && Number.isFinite(rec.sessionCount) ? rec.sessionCount : 0,
      });
    }
    return result;
  } catch {
    return [];
  }
}

/** Global "Video" panel in the left sidebar: picks an open Harness project. */
function makePanelIcon(): React.ComponentType<Record<string, unknown>> {
  return function VideoEditorPanelIcon(props: Record<string, unknown>): React.ReactElement {
    const raw = props.size;
    const size = typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : 18;
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
        <path d="M3 9h18" />
        <path d="M7.2 4.5 9.3 9M12 4.5 14.1 9M16.8 4.5 18.9 9" />
        <path d="m10.2 12.4 4.4 2.6-4.4 2.6z" fill="currentColor" stroke="none" />
      </svg>
    );
  };
}

function makePanelPage(bridge: Bridge, t: (key: string) => string): React.ComponentType<Record<string, unknown>> {
  return function VideoEditorPanel(props: Record<string, unknown>): React.ReactElement {
    const useWorkspaces = props.useWorkspaces as ((selector: (snapshot: unknown) => string) => string) | undefined;
    const packed = typeof useWorkspaces === 'function' ? useWorkspaces(workspacesForSnapshot) : '[]';
    const workspaces = React.useMemo(() => parseWorkspaceItems(packed), [packed]);
    const subscribe = React.useCallback((listener: () => void) => bridge.subscribe(listener), [bridge]);
    const getSnapshot = React.useCallback(() => bridge.getProjectState(), [bridge]);
    const projectState = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
    const enabledProjects = projectState.projects;
    const status = projectState.status;
    const loadError = projectState.error;
    const enabledIds = React.useMemo(
      () => new Set(enabledProjects.map((project) => project.workspaceId)),
      [enabledProjects],
    );
    const [selectedId, setSelectedId] = React.useState('');
    const [busyId, setBusyId] = React.useState<string | null>(null);
    const [notice, setNotice] = React.useState<{ tone: 'ok' | 'info' | 'error'; text: string } | null>(null);
    const selectRef = React.useRef<HTMLSelectElement | null>(null);
    const primaryActionRef = React.useRef<HTMLButtonElement | null>(null);
    const pendingFocusRef = React.useRef<'select' | 'primary' | null>(null);

    React.useEffect(() => {
      if (workspaces.length === 0) {
        if (selectedId !== '') setSelectedId('');
        return;
      }
      if (workspaces.some((workspace) => workspace.workspaceId === selectedId)) return;
      const preferred = workspaces.find((workspace) => enabledIds.has(workspace.workspaceId)) ?? workspaces[0];
      setSelectedId(preferred.workspaceId);
    }, [workspaces, enabledIds, selectedId]);

    React.useEffect(() => {
      void bridge.refreshProjects();
    }, [bridge]);

    // Disabling the last row removes its button from the DOM. Move focus to a
    // stable control after the operation settles instead of dropping it to body.
    React.useEffect(() => {
      if (busyId !== null) return;
      const target = pendingFocusRef.current;
      if (target === null) return;
      pendingFocusRef.current = null;
      if (target === 'select') selectRef.current?.focus();
      else primaryActionRef.current?.focus();
    }, [busyId, enabledProjects, selectedId]);

    const selected = workspaces.find((workspace) => workspace.workspaceId === selectedId) ?? null;
    const selectedEnabled = selected !== null && enabledIds.has(selected.workspaceId);
    const busy = busyId !== null;
    const statusUnknown = status === 'loading' || (status === 'error' && enabledProjects.length === 0);
    const canAct = status === 'ready' && !busy;

    const toggle = async (
      workspaceId: string,
      title: string,
      enable: boolean,
      focusAfter: 'select' | 'primary',
    ): Promise<void> => {
      if (busyId !== null) return;
      pendingFocusRef.current = focusAfter;
      setBusyId(workspaceId);
      setNotice(null);
      try {
        const envelope = enable
          ? await bridge.enableWorkspace(workspaceId)
          : await bridge.disableWorkspace(workspaceId);
        if (envelope.ok === true) {
          const base = enable ? t('panelEnabledNotice') : t('panelDisabledNotice');
          setNotice({ tone: enable ? 'ok' : 'info', text: `${base} «${title}».` });
        } else {
          setNotice({
            tone: 'error',
            text: `${t('panelToggleFailed')}: ${envelope.error?.message ?? t('unknownError')}`,
          });
        }
      } catch (error) {
        setNotice({
          tone: 'error',
          text: `${t('panelToggleFailed')}: ${error instanceof Error ? error.message : String(error)}`,
        });
      } finally {
        setBusyId(null);
      }
    };

    const headerBadgeText = status === 'error'
      ? t('panelLoadErrorBadge')
      : status === 'loading' && enabledProjects.length === 0
        ? t('panelLoading')
        : enabledProjects.length > 0
          ? `${t('panelConnectedCount')}: ${enabledProjects.length}`
          : t('panelNoConnections');
    const headerBadgeClass = status === 'error'
      ? 'dsh-ve-badge dsh-ve-badge-error'
      : enabledProjects.length > 0 && status === 'ready'
        ? 'dsh-ve-badge'
        : 'dsh-ve-badge dsh-ve-badge-muted';
    const selectedBadgeText = statusUnknown
      ? status === 'loading'
        ? t('panelLoading')
        : t('panelStatusUnknown')
      : selectedEnabled
        ? t('panelStatusEnabled')
        : t('panelStatusDisabled');
    const selectedBadgeClass = !statusUnknown && selectedEnabled
      ? 'dsh-ve-badge'
      : 'dsh-ve-badge dsh-ve-badge-muted';

    return (
      <div className="dsh-ve-root">
        <style>{CSS}</style>
        <div className="dsh-ve-inner dsh-ve-panel">
          <header className="dsh-ve-page-head">
            <div>
              <h1 className="dsh-ve-page-title">{t('panelTitle')}</h1>
              <p className="dsh-ve-subtitle">{t('panelSubtitle')}</p>
            </div>
            <span className={headerBadgeClass}>{headerBadgeText}</span>
          </header>

          {status === 'error' ? (
            <div className="dsh-ve-alert" role="alert">
              <div className="dsh-ve-alert-text">
                <span className="dsh-ve-alert-title">{t('panelLoadErrorTitle')}</span>
                {loadError !== '' ? <span className="dsh-ve-alert-detail">{loadError}</span> : null}
              </div>
              <button
                type="button"
                className="dsh-ve-btn dsh-ve-btn-small"
                onClick={() => void bridge.refreshProjects()}
              >
                {t('panelRetry')}
              </button>
            </div>
          ) : null}

          <section className="dsh-ve-card">
            <h2>{t('panelProjectCard')}</h2>
            <p>{t('panelProjectIntro')}</p>
            {workspaces.length === 0 ? (
              <div className="dsh-ve-empty">
                <div className="dsh-ve-empty-title">{t('panelNoWorkspacesTitle')}</div>
                <p className="dsh-ve-note">{t('panelNoWorkspacesBody')}</p>
              </div>
            ) : selected !== null ? (
              <>
                <label className="dsh-ve-field">
                  <span className="dsh-ve-field-label">{t('panelSelectLabel')}</span>
                  <select
                    ref={selectRef}
                    className="dsh-ve-select"
                    value={selected.workspaceId}
                    disabled={busy}
                    onChange={(event) => {
                      setSelectedId(event.target.value);
                      setNotice(null);
                    }}
                  >
                    {workspaces.map((workspace) => (
                      <option key={workspace.workspaceId} value={workspace.workspaceId}>
                        {workspace.path !== '' ? `${workspace.title} — ${workspace.path}` : workspace.title}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="dsh-ve-selected">
                  <div className="dsh-ve-selected-main">
                    <div className="dsh-ve-ws-title">{selected.title}</div>
                    <div className="dsh-ve-ws-path dsh-ve-mono">{selected.path !== '' ? selected.path : '—'}</div>
                    <div className="dsh-ve-meta">{`${t('panelSessions')}: ${selected.sessionCount}`}</div>
                  </div>
                  <span className={selectedBadgeClass}>{selectedBadgeText}</span>
                </div>
                <div className="dsh-ve-actions">
                  <button
                    ref={primaryActionRef}
                    type="button"
                    className={selectedEnabled ? 'dsh-ve-btn' : 'dsh-ve-btn dsh-ve-btn-primary'}
                    disabled={!canAct}
                    onClick={() => void toggle(selected.workspaceId, selected.title, !selectedEnabled, 'primary')}
                  >
                    {busyId === selected.workspaceId
                      ? t('panelWorking')
                      : selectedEnabled
                        ? t('panelDisable')
                        : t('panelEnable')}
                  </button>
                </div>
              </>
            ) : null}
          </section>

          {notice !== null ? (
            <p className={`dsh-ve-notice dsh-ve-notice-${notice.tone}`} role="status">
              {notice.text}
            </p>
          ) : null}

          <section className="dsh-ve-card">
            <h2>{t('panelConnectedTitle')}</h2>
            {status === 'loading' && enabledProjects.length === 0 ? (
              <p className="dsh-ve-note" role="status">{t('panelProjectsLoading')}</p>
            ) : status === 'error' && enabledProjects.length === 0 ? (
              <p className="dsh-ve-note">{t('panelConnectedUnavailable')}</p>
            ) : enabledProjects.length === 0 ? (
              <p className="dsh-ve-note">{t('panelConnectedEmpty')}</p>
            ) : (
              <ul className="dsh-ve-conn-list">
                {enabledProjects.map((project) => (
                  <li key={project.workspaceId} className="dsh-ve-conn-row">
                    <div className="dsh-ve-conn-main">
                      <div className="dsh-ve-ws-title">{project.title !== '' ? project.title : project.workspaceId}</div>
                      <div className="dsh-ve-ws-path dsh-ve-mono">{project.path !== '' ? project.path : '—'}</div>
                    </div>
                    <button
                      type="button"
                      className="dsh-ve-btn dsh-ve-btn-small"
                      disabled={!canAct}
                      onClick={() => void toggle(project.workspaceId, project.title !== '' ? project.title : project.workspaceId, false, 'select')}
                    >
                      {busyId === project.workspaceId ? t('panelWorking') : t('panelDisable')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <p className="dsh-ve-footnote">{t('panelCommandHint')}</p>
          <p className="dsh-ve-footnote">{t('panelFootnote')}</p>
        </div>
      </div>
    );
  };
}

const CSS = `
.dsh-ve-root {
  box-sizing: border-box;
  height: 100%;
  overflow: auto;
  padding: 24px 28px 40px;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-base);
  font-family: inherit;
}
.dsh-ve-inner { max-width: 880px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
.dsh-ve-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.dsh-ve-title { margin: 0 0 4px; font-size: 22px; font-weight: 650; letter-spacing: -0.01em; }
.dsh-ve-subtitle { margin: 0; font-size: 13px; line-height: 1.5; color: var(--dsw-alias-label-secondary); max-width: 620px; }
.dsh-ve-badge {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600;
  color: var(--dsw-alias-state-success-primary);
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
  white-space: nowrap;
}
.dsh-ve-badge::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: var(--dsw-alias-state-success-primary); }
.dsh-ve-card {
  background: var(--dsw-alias-bg-layer-1);
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 12px;
  padding: 16px 18px;
}
.dsh-ve-card h3, .dsh-ve-card h2 { margin: 0 0 8px; font-size: 14px; font-weight: 650; }
.dsh-ve-card p { margin: 0 0 8px; font-size: 13px; line-height: 1.55; color: var(--dsw-alias-label-secondary); }
.dsh-ve-list { margin: 0 0 8px; padding-left: 18px; font-size: 13px; line-height: 1.6; color: var(--dsw-alias-label-primary); }
.dsh-ve-note { margin: 8px 0 0; font-size: 12.5px; line-height: 1.5; color: var(--dsw-alias-label-secondary); }
.dsh-ve-dl { display: grid; grid-template-columns: max-content 1fr; gap: 6px 14px; margin: 0 0 14px; font-size: 13px; }
.dsh-ve-dl dt { color: var(--dsw-alias-label-secondary); }
.dsh-ve-dl dd { margin: 0; overflow-wrap: anywhere; }
.dsh-ve-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; }
.dsh-ve-actions { display: flex; flex-wrap: wrap; gap: 8px; margin: 4px 0 12px; }
.dsh-ve-btn {
  appearance: none; cursor: pointer;
  padding: 7px 14px; border-radius: 8px; font-size: 13px; font-weight: 550; font-family: inherit;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-2);
  border: 1px solid var(--dsw-alias-border-l2);
}
.dsh-ve-btn:hover:not(:disabled) { border-color: var(--dsw-alias-brand-primary); }
.dsh-ve-btn:disabled { opacity: 0.55; cursor: default; }
.dsh-ve-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dsh-ve-btn-primary { color: var(--dsw-alias-bg-base); background: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-label-primary); }
.dsh-ve-btn-primary:hover:not(:disabled) { border-color: var(--dsw-alias-label-primary); opacity: 0.9; }
.dsh-ve-btn-small { padding: 5px 10px; border-radius: 7px; font-size: 12.5px; }
.dsh-ve-hint { margin: 0 0 4px; font-size: 12.5px; color: var(--dsw-alias-label-secondary); }
.dsh-ve-notice { margin: 10px 0 0; padding: 8px 10px; border-radius: 8px; font-size: 13px; line-height: 1.5; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); }
.dsh-ve-notice-ok { color: var(--dsw-alias-state-success-primary); }
.dsh-ve-notice-error { color: var(--dsw-alias-state-error-primary); }
.dsh-ve-panel { max-width: 920px; }
.dsh-ve-page-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.dsh-ve-page-title { margin: 0 0 6px; font-size: 20px; line-height: 28px; font-weight: 500; letter-spacing: 0; }
.dsh-ve-badge-muted { color: var(--dsw-alias-label-secondary); }
.dsh-ve-badge-muted::before { background: var(--dsw-alias-label-secondary); }
.dsh-ve-badge-error { color: var(--dsw-alias-state-error-primary); }
.dsh-ve-badge-error::before { background: var(--dsw-alias-state-error-primary); }
.dsh-ve-alert {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  padding: 10px 12px; border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
}
.dsh-ve-alert-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1 1 280px; }
.dsh-ve-alert-title { font-size: 13px; font-weight: 600; color: var(--dsw-alias-state-error-primary); }
.dsh-ve-alert-detail { font-size: 12px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dsh-ve-field { display: flex; flex-direction: column; gap: 6px; margin: 12px 0 14px; }
.dsh-ve-field-label { font-size: 12.5px; font-weight: 600; color: var(--dsw-alias-label-secondary); }
.dsh-ve-select {
  box-sizing: border-box; width: 100%; height: 38px;
  padding: 0 10px 0 12px; border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font-family: inherit; font-size: 13.5px;
}
.dsh-ve-select:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.dsh-ve-select:disabled { opacity: 0.6; }
.dsh-ve-selected {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; flex-wrap: wrap;
  padding: 12px 14px; margin-bottom: 14px; border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
}
.dsh-ve-selected-main { flex: 1 1 320px; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.dsh-ve-selected .dsh-ve-badge { flex: none; }
.dsh-ve-ws-title { font-size: 13.5px; font-weight: 600; overflow-wrap: anywhere; }
.dsh-ve-ws-path { color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dsh-ve-meta { margin-top: 2px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dsh-ve-empty {
  padding: 14px; border-radius: 10px;
  border: 1px dashed var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
}
.dsh-ve-empty-title { margin: 0 0 4px; font-size: 13px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.dsh-ve-conn-list { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; }
.dsh-ve-conn-row {
  display: flex; align-items: center; justify-content: space-between; gap: 14px;
  padding: 11px 0; border-top: 1px solid var(--dsw-alias-border-l1);
}
.dsh-ve-conn-row:first-child { border-top: 0; padding-top: 4px; }
.dsh-ve-conn-main { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.dsh-ve-footnote { margin: 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary); }
.dsh-ve-editor { max-width: 1180px; }
.dsh-ve-head-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.dsh-ve-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.dsh-ve-toolbar-project { display: flex; align-items: center; gap: 10px; min-width: 0; flex: 1 1 320px; }
.dsh-ve-toolbar-label { font-size: 12px; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.dsh-ve-project-title { font-size: 15px; font-weight: 650; overflow-wrap: anywhere; }
.dsh-ve-toolbar-select { width: auto; min-width: 240px; max-width: 100%; height: 34px; font-size: 13px; }
.dsh-ve-source-line { display: flex; flex-direction: column; gap: 2px; min-width: 0; margin-top: -6px; }
.dsh-ve-source-line .dsh-ve-mono { color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dsh-ve-editor-grid { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(300px, 1fr); gap: 16px; align-items: start; }
.dsh-ve-col { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
@media (max-width: 980px) { .dsh-ve-editor-grid { grid-template-columns: minmax(0, 1fr); } }
.dsh-ve-card-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
.dsh-ve-card-head h3 { margin: 0; }
.dsh-ve-card h4 { margin: 0 0 6px; font-size: 12.5px; font-weight: 600; color: var(--dsw-alias-label-secondary); }
.dsh-ve-seg { display: inline-flex; padding: 2px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); gap: 2px; }
.dsh-ve-seg-btn { appearance: none; border: 0; background: transparent; color: var(--dsw-alias-label-secondary); font-family: inherit; font-size: 12.5px; font-weight: 550; padding: 5px 10px; border-radius: 6px; cursor: pointer; }
.dsh-ve-seg-btn-active { background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); box-shadow: 0 0 0 1px var(--dsw-alias-border-l2); }
.dsh-ve-seg-btn:disabled { opacity: 0.45; cursor: default; }
.dsh-ve-seg-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.dsh-ve-video-wrap { position: relative; border-radius: 10px; overflow: hidden; background: #000; border: 1px solid var(--dsw-alias-border-l1); display: flex; align-items: center; justify-content: center; min-height: 180px; }
.dsh-ve-video-loading { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: rgba(0, 0, 0, 0.55); color: #fff; font-size: 13px; pointer-events: none; }
.dsh-ve-row-message { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.dsh-ve-video { display: block; width: 100%; max-height: min(56vh, 520px); background: #000; }
.dsh-ve-time-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 8px; font-size: 12.5px; color: var(--dsw-alias-label-primary); flex-wrap: wrap; }
.dsh-ve-meta { font-size: 12px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dsh-ve-timeline { position: relative; display: block; width: 100%; height: 26px; margin: 8px 0 4px; padding: 0; border-radius: 6px; overflow: hidden; background: rgba(127, 127, 127, 0.25); border: 1px solid var(--dsw-alias-border-l1); cursor: pointer; }
.dsh-ve-timeline:disabled { cursor: default; opacity: 0.85; }
.dsh-ve-timeline-keep { position: absolute; top: 0; bottom: 0; background: var(--dsw-alias-brand-primary, #4f8cff); opacity: 0.75; pointer-events: none; }
.dsh-ve-timeline-cut { position: absolute; top: 0; bottom: 0; background: #d9534f; opacity: 0.9; pointer-events: none; }
.dsh-ve-timeline-head { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: #fff; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.45); pointer-events: none; z-index: 2; }
.dsh-ve-timeline-scale { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.dsh-ve-tracks { display: flex; flex-direction: column; gap: 5px; margin: 10px 0 4px; }
.dsh-ve-track-row { display: flex; align-items: center; gap: 8px; min-height: 28px; }
.dsh-ve-track-label { flex: 0 0 72px; font-size: 11.5px; color: var(--dsw-alias-label-secondary); }
.dsh-ve-track-lane { position: relative; flex: 1 1 auto; height: 28px; overflow: hidden; border-radius: 6px; background: rgba(127, 127, 127, 0.2); border: 1px solid var(--dsw-alias-border-l1); cursor: pointer; user-select: none; }
.dsh-ve-tl-keep { position: absolute; top: 0; bottom: 0; background: var(--dsw-alias-brand-primary, #4f8cff); opacity: 0.75; pointer-events: none; }
.dsh-ve-tl-cut { position: absolute; top: 0; bottom: 0; background: #d9534f; opacity: 0.85; pointer-events: none; }
.dsh-ve-cut-block { position: absolute; top: 3px; bottom: 3px; min-width: 6px; border-radius: 4px; background: #d9534f; border: 1px solid rgba(255, 255, 255, 0.45); cursor: grab; touch-action: none; display: flex; align-items: center; justify-content: center; box-sizing: border-box; }
.dsh-ve-cut-block:active { cursor: grabbing; }
.dsh-ve-cut-block-active { background: #ff7b6b; box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.4); z-index: 3; }
.dsh-ve-cut-block-label { font-size: 10px; line-height: 1; color: #fff; pointer-events: none; }
.dsh-ve-cut-handle { position: absolute; top: 0; bottom: 0; width: 7px; background: rgba(255, 255, 255, 0.65); cursor: ew-resize; touch-action: none; }
.dsh-ve-cut-handle-left { left: 0; border-radius: 4px 0 0 4px; }
.dsh-ve-cut-handle-right { right: 0; border-radius: 0 4px 4px 0; }
.dsh-ve-cue-block { position: absolute; top: 7px; height: 12px; border-radius: 2px; background: var(--dsw-alias-state-success-primary, #3fb950); opacity: 0.85; pointer-events: none; }
.dsh-ve-track-empty { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 11px; color: var(--dsw-alias-label-secondary); pointer-events: none; }
.dsh-ve-track-playhead { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: #fff; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.5); pointer-events: none; z-index: 4; }
.dsh-ve-tracks-ruler { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-left: 80px; }
.dsh-ve-project-actions { margin: 2px 0 10px; }
.dsh-ve-btn-danger { border-color: #d9534f !important; color: #ff8b83 !important; }
.dsh-ve-crop { margin: 8px 0 4px; padding: 8px 10px; border-radius: 8px; background: rgba(127, 127, 127, 0.1); border: 1px solid var(--dsw-alias-border-l1); }
.dsh-ve-crop h4 { margin: 0 0 6px; font-size: 12.5px; }
.dsh-ve-crop-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 12px; margin: 4px 0; color: var(--dsw-alias-label-primary); }
.dsh-ve-crop-row input[type='range'] { flex: 1 1 140px; min-width: 80px; }
.dsh-ve-preview-mode { margin-left: auto; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l1); font-size: 11px; color: var(--dsw-alias-label-secondary); max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-ve-preview-mode-stream { color: var(--dsw-alias-state-success-primary, #3fb950); border-color: currentColor; }
.dsh-ve-runtime { margin: 8px 0 0; font-size: 12px; line-height: 1.4; overflow-wrap: anywhere; color: var(--dsw-alias-label-secondary); }
.dsh-ve-runtime-ok { color: var(--dsw-alias-state-success-primary, #3fb950); }
.dsh-ve-runtime-error { color: var(--dsw-alias-state-danger-primary, #f85149); }
.dsh-ve-marks { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 8px; }
.dsh-ve-mark { padding: 8px 10px; border-radius: 8px; background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1); display: flex; flex-direction: column; gap: 2px; }
.dsh-ve-mark-label { font-size: 11.5px; color: var(--dsw-alias-label-secondary); }
.dsh-ve-mark-value { font-size: 14px; font-weight: 600; }
.dsh-ve-mark-range { grid-column: 1 / -1; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.dsh-ve-hint-error { color: var(--dsw-alias-state-error-primary); margin: 4px 0 0; font-size: 12.5px; }
.dsh-ve-cuts-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--dsw-alias-border-l1); }
.dsh-ve-cuts-head h4 { margin: 0; }
.dsh-ve-cut-list { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; max-height: 220px; overflow: auto; }
.dsh-ve-cut-row { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 8px; background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1); font-size: 12.5px; }
.dsh-ve-cut-row .dsh-ve-cut-why { flex: 1; min-width: 0; overflow-wrap: anywhere; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dsh-ve-icon-btn { appearance: none; cursor: pointer; width: 26px; height: 26px; border-radius: 6px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-secondary); font-size: 15px; line-height: 1; display: inline-flex; align-items: center; justify-content: center; flex: none; }
.dsh-ve-icon-btn:hover:not(:disabled) { color: var(--dsw-alias-state-error-primary); border-color: var(--dsw-alias-state-error-primary); }
.dsh-ve-icon-btn:disabled { opacity: 0.5; cursor: default; }
.dsh-ve-icon-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.dsh-ve-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
.dsh-ve-chip { font-size: 11.5px; padding: 2px 7px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); }
.dsh-ve-check { display: flex; align-items: flex-start; gap: 8px; margin: 8px 0 10px; font-size: 13px; color: var(--dsw-alias-label-primary); cursor: pointer; }
.dsh-ve-check input { margin-top: 2px; accent-color: var(--dsw-alias-brand-primary); }
.dsh-ve-field-compact { margin-top: 8px; margin-bottom: 10px; gap: 4px; }
.dsh-ve-select-compact { height: 34px; font-size: 13px; }
.dsh-ve-render-info { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--dsw-alias-border-l1); }
.dsh-ve-render-path { font-size: 11.5px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; word-break: break-all; margin: 2px 0 6px; }
.dsh-ve-cues { display: flex; flex-direction: column; gap: 2px; margin: 8px 0; max-height: 360px; overflow: auto; border-top: 1px solid var(--dsw-alias-border-l1); border-bottom: 1px solid var(--dsw-alias-border-l1); padding: 4px 0; }
.dsh-ve-cue { appearance: none; border: 0; background: transparent; color: var(--dsw-alias-label-primary); font-family: inherit; font-size: 13px; line-height: 1.45; text-align: left; display: grid; grid-template-columns: 58px 1fr; gap: 8px; padding: 5px 6px; border-radius: 6px; cursor: pointer; }
.dsh-ve-cue:hover { background: var(--dsw-alias-bg-layer-2); }
.dsh-ve-cue:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
.dsh-ve-cue-time { color: var(--dsw-alias-label-secondary); font-size: 11.5px; padding-top: 1px; }
.dsh-ve-cue-text { white-space: pre-line; overflow-wrap: anywhere; }
.dsh-ve-details { margin-top: 8px; font-size: 12.5px; color: var(--dsw-alias-label-secondary); }
.dsh-ve-details summary { cursor: pointer; }
.dsh-ve-details p { margin: 8px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--dsw-alias-label-primary); }
.dsh-ve-render-done { margin: 0; color: var(--dsw-alias-state-success-primary); font-size: 12.5px; }
.dsh-ve-btn-row { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
`;

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00.0';
  const total = Math.max(0, seconds);
  if (total >= 3600) {
    const h = Math.floor(total / 3600);
    const m = Math.floor((total - h * 3600) / 60);
    const s = Math.floor(total - h * 3600 - m * 60);
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  const m = Math.floor(total / 60);
  const s = total - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

function isEditorState(value: unknown): value is EditorState {
  return typeof value === 'object' && value !== null && Array.isArray((value as { projects?: unknown }).projects);
}

function effectiveStyle(project: EditorProject): EditorSubtitleStyle {
  if (project.style !== null) return project.style;
  if (project.settings.format === 'vertical') {
    return { fontName: 'Segoe UI', fontSize: 84, marginV: 420, outline: 3, textColor: '#FFFFFF', outlineColor: '#000000', bold: true };
  }
  if (project.settings.format === 'square') {
    return { fontName: 'Segoe UI', fontSize: 64, marginV: 140, outline: 3, textColor: '#FFFFFF', outlineColor: '#000000', bold: true };
  }
  return { fontName: 'Segoe UI', fontSize: 58, marginV: 70, outline: 3, textColor: '#FFFFFF', outlineColor: '#000000', bold: true };
}

/** Mirrors keepSegments() on the host for live timeline previews during a drag. */
function computeKeepSegments(duration: number, cuts: readonly EditorCut[]): EditorKeepSegment[] {
  const sorted = cuts
    .map((cut) => ({ start: Math.max(0, Math.min(duration, cut.start)), end: Math.max(0, Math.min(duration, cut.end)) }))
    .filter((cut) => cut.end > cut.start)
    .toSorted((a, b) => a.start - b.start);
  const merged: Array<{ start: number; end: number }> = [];
  for (const cut of sorted) {
    const last = merged[merged.length - 1];
    if (last !== undefined && cut.start <= last.end + 0.0005) last.end = Math.max(last.end, cut.end);
    else merged.push({ ...cut });
  }
  const keep: EditorKeepSegment[] = [];
  let cursor = 0;
  for (const cut of merged) {
    if (cut.start - cursor > 0.001) keep.push({ start: cursor, end: cut.start });
    cursor = Math.max(cursor, cut.end);
  }
  if (duration - cursor > 0.001) keep.push({ start: cursor, end: duration });
  return keep;
}

function makeView(bridge: Bridge, t: (key: string) => string): React.ComponentType<Record<string, unknown>> {
  return function VideoEditorView(props: Record<string, unknown>): React.ReactElement {
    const sessionId = typeof props.sessionId === 'string' ? props.sessionId : '';
    const useWorkspaces = props.useWorkspaces as ((selector: (snapshot: unknown) => string) => string) | undefined;
    const packed =
      typeof useWorkspaces === 'function'
        ? useWorkspaces((snapshot: unknown): string => {
            const items =
              typeof snapshot === 'object' && snapshot !== null
                ? ((snapshot as { items?: unknown }).items as Array<Record<string, unknown>> | undefined)
                : undefined;
            if (!Array.isArray(items)) return '';
            for (const item of items) {
              if (item !== null && typeof item === 'object' && Array.isArray(item.sessionIds) && item.sessionIds.includes(sessionId)) {
                const workspaceId = typeof item.workspaceId === 'string' ? item.workspaceId : '';
                return `${workspaceId}\u0000${typeof item.title === 'string' ? item.title : ''}\u0000${typeof item.path === 'string' ? item.path : ''}`;
              }
            }
            return '';
          })
        : '';
    const parts = typeof packed === 'string' && packed !== '' ? packed.split('\u0000') : [];
    const workspaceId = parts.length === 3 ? parts[0] : '';

    const [editor, setEditor] = React.useState<EditorState | null>(null);
    const [loadStatus, setLoadStatus] = React.useState<'loading' | 'ready' | 'error'>('loading');
    const [loadError, setLoadError] = React.useState('');
    const [projectId, setProjectId] = React.useState('');
    const [busy, setBusy] = React.useState<string | null>(null);
    const [notice, setNotice] = React.useState<{ tone: 'ok' | 'info' | 'error'; text: string } | null>(null);
    const [viewSource, setViewSource] = React.useState<'source' | 'output'>('source');
    const [videoKey, setVideoKey] = React.useState(0);
    const [videoError, setVideoError] = React.useState(false);
    const [previewUrl, setPreviewUrl] = React.useState<string | null>(null);
    const [previewLoading, setPreviewLoading] = React.useState(false);
    const [previewAttempt, setPreviewAttempt] = React.useState(0);
    const [currentTime, setCurrentTime] = React.useState(0);
    const [markIn, setMarkIn] = React.useState<number | null>(null);
    const [markOut, setMarkOut] = React.useState<number | null>(null);
    const [format, setFormat] = React.useState<EditorSettings['format']>('source');
    const [draft, setDraft] = React.useState(true);
    const [subtitles, setSubtitles] = React.useState<EditorSettings['subtitles']>('off');
    const [cropX, setCropX] = React.useState(0);
    const [cropY, setCropY] = React.useState(0);
    const [importPath, setImportPath] = React.useState('');
    const [uploadPercent, setUploadPercent] = React.useState<number | null>(null);
    const [renaming, setRenaming] = React.useState(false);
    const [renameValue, setRenameValue] = React.useState('');
    const [confirmDelete, setConfirmDelete] = React.useState(false);
    const [previewMode, setPreviewMode] = React.useState<'loading' | 'stream' | 'blob' | 'error'>('loading');
    const [dragCut, setDragCut] = React.useState<{ index: number; start: number; end: number; mode: 'move' | 'start' | 'end' } | null>(null);
    const fileInputRef = React.useRef<HTMLInputElement | null>(null);
    const restartStreamRef = React.useRef<((time: number) => void) | null>(null);
    const streamingRef = React.useRef(false);
    const dragCutRef = React.useRef(dragCut);
    dragCutRef.current = dragCut;
    const videoRef = React.useRef<HTMLVideoElement | null>(null);
    const loadSeqRef = React.useRef(0);
    const pendingSeekRef = React.useRef<number | null>(null);
    const previousProjectIdRef = React.useRef('');

    const applyEditorState = React.useCallback((next: EditorState, successText?: string): void => {
      const nextId = next.activeProjectId ?? '';
      const changed = nextId !== previousProjectIdRef.current;
      previousProjectIdRef.current = nextId;
      setEditor(next);
      setProjectId(nextId);
      setLoadStatus('ready');
      setLoadError('');
      if (changed) {
        setViewSource('source');
        setMarkIn(null);
        setMarkOut(null);
        setVideoError(false);
        setCurrentTime(0);
        pendingSeekRef.current = null;
        setVideoKey((value) => value + 1);
      }
      if (successText !== undefined) setNotice({ tone: 'ok', text: successText });
    }, []);

    const load = React.useCallback(
      async (
        requestedId: string,
        options: { silent?: boolean; quiet?: boolean; noticeOnSuccess?: string } = {},
      ): Promise<void> => {
        if (workspaceId === '') {
          setLoadStatus('ready');
          return;
        }
        const seq = ++loadSeqRef.current;
        if (options.silent !== true) setLoadStatus('loading');
        try {
          const envelope = await bridge.getEditor(workspaceId, requestedId);
          if (seq !== loadSeqRef.current) return;
          if (envelope.ok !== true || !isEditorState(envelope.editor)) {
            const detail = envelope.error?.message ?? t('unknownError');
            if (options.silent === true && options.quiet !== true) {
              setNotice({ tone: 'error', text: `${t('refreshFailed')}: ${detail}` });
              return;
            }
            if (options.quiet === true) return;
            setLoadStatus('error');
            setLoadError(detail);
            return;
          }
          if (options.silent === true) {
            applyEditorState(envelope.editor, options.quiet === true ? undefined : (options.noticeOnSuccess ?? t('refreshDone')));
          } else {
            applyEditorState(envelope.editor);
          }
        } catch (error) {
          if (seq !== loadSeqRef.current) return;
          const detail = error instanceof Error ? error.message : String(error);
          if (options.silent === true) {
            if (options.quiet !== true) setNotice({ tone: 'error', text: `${t('refreshFailed')}: ${detail}` });
            return;
          }
          setLoadStatus('error');
          setLoadError(detail);
        }
      },
      [applyEditorState, bridge, t, workspaceId],
    );

    React.useEffect(() => {
      loadSeqRef.current += 1;
      previousProjectIdRef.current = '';
      setEditor(null);
      setProjectId('');
      setNotice(null);
      setLoadError('');
      setLoadStatus('loading');
      setMarkIn(null);
      setMarkOut(null);
      setViewSource('source');
      setCurrentTime(0);
      setVideoError(false);
      pendingSeekRef.current = null;
      if (workspaceId !== '') void load('');
      else setLoadStatus('ready');
    }, [workspaceId, load]);

    // While the one-time runtime preparation is running, poll the state
    // quietly so the banner switches to "ready" without user action.
    const asrRuntimeState = editor?.runtime?.asr.state;
    const ffmpegRuntimeState = editor?.runtime?.ffmpeg;
    React.useEffect(() => {
      if (asrRuntimeState !== 'provisioning' && asrRuntimeState !== 'not_installed') return;
      let attempts = 0;
      const timer = window.setInterval(() => {
        attempts += 1;
        if (asrRuntimeState === 'not_installed' && attempts > 6) {
          window.clearInterval(timer);
          return;
        }
        void load(projectId, { silent: true, quiet: true });
      }, 2500);
      return () => window.clearInterval(timer);
    }, [asrRuntimeState, ffmpegRuntimeState, load, projectId]);

    const project = editor?.project ?? null;
    const serverSettings = project?.settings;
    React.useEffect(() => {
      if (serverSettings === undefined) return;
      setFormat(serverSettings.format);
      setDraft(serverSettings.draft);
      setSubtitles(serverSettings.subtitles);
      setCropX(serverSettings.cropX ?? 0);
      setCropY(serverSettings.cropY ?? 0);
    }, [project?.id, serverSettings?.format, serverSettings?.draft, serverSettings?.subtitles, serverSettings?.cropX, serverSettings?.cropY]);

    const applyEnvelope = React.useCallback(
      (envelope: EditorEnvelope, successText?: string, errorPrefix?: string): boolean => {
        if (envelope.ok === true && isEditorState(envelope.editor)) {
          applyEditorState(envelope.editor, successText);
          return true;
        }
        const detail = envelope.error?.message ?? t('unknownError');
        setNotice({ tone: 'error', text: errorPrefix !== undefined ? `${errorPrefix}: ${detail}` : detail });
        return false;
      },
      [applyEditorState, t],
    );

    const runCommand = async (
      command: string,
      args: Record<string, unknown>,
      successText: string,
      errorPrefix: string,
      afterSuccess?: (envelope: EditorEnvelope) => void,
    ): Promise<void> => {
      if (busy !== null || workspaceId === '') return;
      setBusy(command);
      setNotice(null);
      try {
        const envelope = await bridge.editorCommand(workspaceId, projectId, command, args);
        if (applyEnvelope(envelope, successText, errorPrefix)) afterSuccess?.(envelope);
      } catch (error) {
        setNotice({ tone: 'error', text: `${errorPrefix}: ${error instanceof Error ? error.message : String(error)}` });
      } finally {
        setBusy(null);
      }
    };

    const disableProject = async (): Promise<void> => {
      if (busy !== null || sessionId === '') return;
      setBusy('disable');
      setNotice(null);
      try {
        const envelope = await bridge.disableProject(sessionId);
        if (envelope.ok === true) {
          setNotice({ tone: 'info', text: t('disabledNotice') });
        } else {
          setNotice({ tone: 'error', text: `${t('disableFailed')}: ${envelope.error?.message ?? t('unknownError')}` });
        }
      } catch (error) {
        setNotice({ tone: 'error', text: `${t('disableFailed')}: ${error instanceof Error ? error.message : String(error)}` });
      } finally {
        setBusy(null);
      }
    };

    const effView: 'source' | 'output' = viewSource === 'output' && project?.lastRender !== null && project?.lastRender !== undefined ? 'output' : 'source';
    const mediaUrl = project !== null
      ? `/video-editor/media?workspaceId=${encodeURIComponent(workspaceId)}&projectId=${encodeURIComponent(project.id)}&kind=${effView}&v=${encodeURIComponent(effView === 'output' ? project.lastRender?.id ?? 'none' : 'source')}`
      : '';
    const streamUrl = project !== null
      ? `${STREAM_URL}?workspaceId=${encodeURIComponent(workspaceId)}&projectId=${encodeURIComponent(project.id)}&kind=${effView}&v=${encodeURIComponent(effView === 'output' ? project.lastRender?.id ?? 'none' : 'source')}`
      : '';
    const effectiveDuration = effView === 'output' && project?.lastRender !== null && project?.lastRender !== undefined
      ? project.lastRender.duration
      : (project?.media.duration ?? 0);
    const rangeValid = markIn !== null && markOut !== null && markOut > markIn;
    const canEdit = effView === 'source' && busy === null && project !== null;
    const effectiveSubtitleStyle = project !== null ? effectiveStyle(project) : null;

    // Preview tries MSE first: ffmpeg streams fragmented MP4 and the client
    // keeps only a bounded window in the SourceBuffer. If MSE/codec is not
    // available, it falls back to the full Blob URL (seekable under dsh-app://).
    React.useEffect(() => {
      let cancelled = false;
      let blobObjectUrl: string | null = null;
      let mediaSourceUrl: string | null = null;
      let activeController: AbortController | null = null;
      let activeMediaSource: MediaSource | null = null;
      let activeSourceBuffer: SourceBuffer | null = null;
      let detachSeeking: (() => void) | null = null;
      let fallbackStarted = false;
      let epoch = 0;
      let restarting = false;
      const video = videoRef.current;
      const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
      const isBuffered = (target: number): boolean => {
        const v = videoRef.current;
        if (v === null) return false;
        try {
          const ranges = v.buffered;
          for (let i = 0; i < ranges.length; i += 1) {
            if (target >= ranges.start(i) + 0.05 && target <= ranges.end(i) - 0.15) return true;
          }
        } catch { /* ignore */ }
        return false;
      };
      const waitForUpdate = (sb: SourceBuffer): Promise<void> => new Promise((resolve, reject) => {
        const ok = (): void => { cleanup(); resolve(); };
        const bad = (): void => { cleanup(); reject(new Error('SourceBuffer error')); };
        const cleanup = (): void => { sb.removeEventListener('updateend', ok); sb.removeEventListener('error', bad); };
        sb.addEventListener('updateend', ok);
        sb.addEventListener('error', bad);
      });
      const loadBlobFallback = async (): Promise<void> => {
        if (fallbackStarted || cancelled) return;
        fallbackStarted = true;
        epoch += 1;
        streamingRef.current = false;
        restartStreamRef.current = null;
        if (activeController !== null) { activeController.abort(); activeController = null; }
        detachSeeking?.(); detachSeeking = null;
        activeSourceBuffer = null;
        activeMediaSource = null;
        setPreviewUrl(null);
        setPreviewMode('loading');
        setPreviewLoading(true);
        try {
          const response = await fetch(mediaUrl, {
            method: 'GET',
            credentials: 'same-origin',
            headers: { accept: 'video/mp4,video/*;q=0.9,*/*;q=0.1' },
          });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const blob = await response.blob();
          if (cancelled) return;
          blobObjectUrl = URL.createObjectURL(blob);
          setPreviewUrl(blobObjectUrl);
          setPreviewMode('blob');
          setPreviewLoading(false);
        } catch {
          if (cancelled) return;
          setPreviewMode('error');
          setPreviewLoading(false);
          setVideoError(true);
        }
      };
      const startStream = async (startAt: number): Promise<void> => {
        if (cancelled || fallbackStarted || streamUrl === '') return;
        const myEpoch = ++epoch;
        if (activeController !== null) activeController.abort();
        const controller = new AbortController();
        activeController = controller;
        restarting = true;
        streamingRef.current = true;
        setPreviewMode('stream');
        setPreviewLoading(true);
        try {
          const response = await fetch(`${streamUrl}&start=${startAt.toFixed(3)}`, {
            method: 'GET',
            credentials: 'same-origin',
            signal: controller.signal,
            headers: { accept: 'video/mp4' },
          });
          if (!response.ok || response.body === null) throw new Error(`HTTP ${response.status}`);
          const mime = response.headers.get('x-mse-mime') ?? '';
          const targetVideo = videoRef.current;
          if (targetVideo === null || typeof MediaSource === 'undefined' || mime === '' || !MediaSource.isTypeSupported(mime)) {
            try { void response.body.cancel(); } catch { /* ignore */ }
            throw new Error('MSE_UNSUPPORTED');
          }
          detachSeeking?.(); detachSeeking = null;
          if (mediaSourceUrl !== null) { try { URL.revokeObjectURL(mediaSourceUrl); } catch { /* ignore */ } }
          const ms = new MediaSource();
          activeMediaSource = ms;
          mediaSourceUrl = URL.createObjectURL(ms);
          const sourceBufferReady = new Promise<SourceBuffer>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('MSE open timeout')), 8000);
            ms.addEventListener('sourceopen', () => {
              clearTimeout(timer);
              try {
                if (Number.isFinite(effectiveDuration) && effectiveDuration > 0) ms.duration = effectiveDuration;
                const sb = ms.addSourceBuffer(mime);
                activeSourceBuffer = sb;
                resolve(sb);
              } catch (error) { reject(error); }
            }, { once: true });
          });
          targetVideo.src = mediaSourceUrl;
          targetVideo.load();
          const sb = await sourceBufferReady;
          if (cancelled || myEpoch !== epoch) return;
          sb.timestampOffset = startAt;
          const onSeeking = (): void => {
            const current = videoRef.current;
            if (current === null || !streamingRef.current || restarting || fallbackStarted || cancelled) return;
            const target = current.currentTime;
            if (!isBuffered(target) && Math.abs(target - startAt) > 0.25) {
              void startStream(target);
            }
          };
          targetVideo.addEventListener('seeking', onSeeking);
          detachSeeking = () => targetVideo.removeEventListener('seeking', onSeeking);
          restartStreamRef.current = (time: number): void => { void startStream(Math.max(0, time)); };
          const reader = response.body.getReader();
          let firstChunk = true;
          let lastAheadRelease = Date.now();
          while (!cancelled && !controller.signal.aborted && myEpoch === epoch) {
            const chunk = await reader.read();
            if (chunk.done || chunk.value === undefined) break;
            if (myEpoch !== epoch) break;
            const value = chunk.value;
            if (value.byteLength === 0) continue;
            const update = waitForUpdate(sb);
            try {
              sb.appendBuffer(value);
            } catch (error) {
              const name = error instanceof DOMException ? error.name : '';
              if (name === 'QuotaExceededError') {
                const v = videoRef.current;
                const ranges = sb.buffered;
                if (v !== null && ranges.length > 0) {
                  const end = Math.min(v.currentTime - 5, ranges.end(ranges.length - 1));
                  if (end > ranges.start(0)) {
                    const ev = waitForUpdate(sb);
                    sb.remove(ranges.start(0), end);
                    await ev;
                    const retry = waitForUpdate(sb);
                    sb.appendBuffer(value);
                    await retry;
                  } else throw error;
                } else throw error;
              } else throw error;
            }
            await update;
            if (cancelled || myEpoch !== epoch) break;
            if (firstChunk) {
              firstChunk = false;
              setPreviewLoading(false);
              try {
                if (Math.abs(targetVideo.currentTime - startAt) > 0.3) targetVideo.currentTime = startAt;
              } catch { /* seek after fragment arrives */ }
              restarting = false;
            }
            // Backpressure: fetch/ffmpeg may only run ~40 seconds ahead of playback.
            for (;;) {
              if (cancelled || controller.signal.aborted || myEpoch !== epoch) break;
              const v = videoRef.current;
              if (v === null || sb.buffered.length === 0) break;
              const end = sb.buffered.end(sb.buffered.length - 1);
              const ahead = end - v.currentTime;
              if (ahead <= 40) break;
              if (Date.now() - lastAheadRelease > 4000) {
                try { if (v.paused) targetVideo.currentTime = v.currentTime; } catch { /* ignore */ }
                lastAheadRelease = Date.now();
              }
              await sleep(250);
            }
            // Evict long-played history so memory stays bounded for hours-long files.
            try {
              const v = videoRef.current;
              if (v !== null && sb.buffered.length > 0) {
                const start = sb.buffered.start(0);
                const end = sb.buffered.end(sb.buffered.length - 1);
                if (end - start > 120 && v.currentTime - start > 60) {
                  const removeEnd = Math.min(v.currentTime - 30, end);
                  if (removeEnd - start > 1) {
                    const ev = waitForUpdate(sb);
                    sb.remove(start, removeEnd);
                    await ev;
                  }
                }
              }
            } catch { /* eviction is best-effort */ }
          }
          if (!cancelled && myEpoch === epoch && activeMediaSource !== null && activeMediaSource.readyState === 'open') {
            try { activeMediaSource.endOfStream(); } catch { /* already closed */ }
          }
        } catch (error) {
          if (cancelled || myEpoch !== epoch || controller.signal.aborted) return;
          if (error instanceof DOMException && error.name === 'AbortError') return;
          void loadBlobFallback();
        } finally {
          restarting = false;
        }
      };
      setPreviewUrl(null);
      setVideoError(false);
      setPreviewMode('loading');
      setPreviewLoading(mediaUrl !== '');
      streamingRef.current = false;
      restartStreamRef.current = null;
      if (mediaUrl === '') return;
      void startStream(0);
      return () => {
        cancelled = true;
        epoch += 1;
        if (activeController !== null) activeController.abort();
        detachSeeking?.();
        streamingRef.current = false;
        restartStreamRef.current = null;
        if (mediaSourceUrl !== null) URL.revokeObjectURL(mediaSourceUrl);
        if (blobObjectUrl !== null) URL.revokeObjectURL(blobObjectUrl);
      };
    }, [mediaUrl, streamUrl, previewAttempt, effectiveDuration]);

    const switchView = (next: 'source' | 'output'): void => {
      if (project === null) return;
      if (next === 'output' && project.lastRender === null) return;
      if (next === effView) return;
      pendingSeekRef.current = null;
      setViewSource(next);
      setCurrentTime(0);
      setVideoError(false);
    };

    const seekTo = (time: number): void => {
      if (project === null) return;
      const target = Math.max(0, time);
      pendingSeekRef.current = target;
      if (effView !== 'source') {
        setViewSource('source');
        setCurrentTime(target);
        setVideoError(false);
        return;
      }
      const video = videoRef.current;
      if (video !== null) {
        if (streamingRef.current && restartStreamRef.current !== null) {
          let available = false;
          try {
            const ranges = video.buffered;
            for (let i = 0; i < ranges.length; i += 1) {
              if (target >= ranges.start(i) + 0.05 && target <= ranges.end(i) - 0.2) available = true;
            }
          } catch { /* ignore */ }
          if (!available) {
            restartStreamRef.current(target);
            setCurrentTime(target);
            return;
          }
        }
        try {
          video.currentTime = target;
        } catch {
          // The media element may not have metadata yet; keep the displayed time.
        }
      }
      setCurrentTime(target);
    };

    const markAtCursor = (which: 'in' | 'out'): void => {
      if (!canEdit || project === null) return;
      const time = Math.round(Math.max(0, Math.min(currentTime, project.media.duration)) * 1000) / 1000;
      if (which === 'in') setMarkIn(time);
      else setMarkOut(time);
      setNotice(null);
    };

    const sendSelectionRange = async (): Promise<void> => {
      if (busy !== null) return;
      if (markIn === null || markOut === null || markOut <= markIn) {
        setNotice({ tone: 'error', text: t('marksInvalid') });
        return;
      }
      if (sessionId === '') return;
      setBusy('selection');
      setNotice(null);
      try {
        const envelope = await bridge.sendSelection(sessionId, {
          kind: 'range',
          timeRange: { from: markIn, to: markOut, unit: 'seconds' },
          note: 'Выделено во вкладке «Видео»',
        });
        if (envelope.ok === true) {
          setNotice({ tone: 'ok', text: t('selectionSent') });
        } else {
          setNotice({ tone: 'error', text: `${t('selectionFailed')}: ${envelope.error?.message ?? t('unknownError')}` });
        }
      } catch (error) {
        setNotice({ tone: 'error', text: `${t('selectionFailed')}: ${error instanceof Error ? error.message : String(error)}` });
      } finally {
        setBusy(null);
      }
    };

    const keepOnlyRange = async (): Promise<void> => {
      if (busy !== null || project === null) return;
      if (markIn === null || markOut === null || markOut <= markIn) {
        setNotice({ tone: 'error', text: t('marksInvalid') });
        return;
      }
      const duration = project.media.duration;
      const needBefore = markIn > 0.01;
      const needAfter = markOut < duration - 0.01;
      if (!needBefore && !needAfter) {
        setNotice({ tone: 'error', text: t('keepOnlyFull') });
        return;
      }
      setBusy('keep_only');
      setNotice(null);
      try {
        const steps: Array<{ start: number; end: number }> = [];
        if (needBefore) steps.push({ start: 0, end: markIn });
        if (needAfter) steps.push({ start: markOut, end: duration });
        let last: EditorEnvelope | null = null;
        for (const step of steps) {
          const envelope = await bridge.editorCommand(workspaceId, projectId, 'cut_add', {
            start: step.start,
            end: step.end,
            why: 'оставить только выбранный фрагмент',
          });
          if (envelope.ok !== true || !isEditorState(envelope.editor)) {
            setNotice({ tone: 'error', text: `${t('cutFailed')}: ${envelope.error?.message ?? t('unknownError')}` });
            return;
          }
          last = envelope;
          applyEditorState(envelope.editor);
        }
        if (last !== null) applyEnvelope(last, t('cutKept'));
        setMarkIn(null);
        setMarkOut(null);
      } catch (error) {
        setNotice({ tone: 'error', text: `${t('cutFailed')}: ${error instanceof Error ? error.message : String(error)}` });
      } finally {
        setBusy(null);
      }
    };

    const suggestCuts = async (): Promise<void> => {
      if (busy !== null || project === null) return;
      const before = project.cuts.length;
      setBusy('cut_suggest');
      setNotice(null);
      try {
        const envelope = await bridge.editorCommand(workspaceId, projectId, 'cut_suggest', {});
        if (applyEnvelope(envelope, undefined, t('cutFailed'))) {
          const after = envelope.editor?.project?.cuts.length ?? before;
          setNotice({ tone: 'ok', text: after > before ? t('suggestDone') : t('suggestNone') });
        }
      } catch (error) {
        setNotice({ tone: 'error', text: `${t('cutFailed')}: ${error instanceof Error ? error.message : String(error)}` });
      } finally {
        setBusy(null);
      }
    };

    const runRender = async (): Promise<void> => {
      if (busy !== null || project === null || workspaceId === '') return;
      if (subtitles === 'burn' && project.transcript === null) {
        setNotice({ tone: 'error', text: t('burnNeedTranscript') });
        return;
      }
      setBusy('render');
      setNotice(null);
      try {
        const envelope = await bridge.editorCommand(workspaceId, projectId, 'render', { format, draft, subtitles, cropX, cropY });
        if (envelope.ok === true && isEditorState(envelope.editor)) {
          applyEditorState(envelope.editor);
          setViewSource('output');
          pendingSeekRef.current = null;
          setCurrentTime(0);
          setVideoError(false);
          setVideoKey((value) => value + 1);
          setMarkIn(null);
          setMarkOut(null);
          const render = envelope.render;
          setNotice({
            tone: 'ok',
            text: render !== undefined
              ? `${t('renderDone')}: ${formatClock(render.duration)} · ${render.width}×${render.height} · ${formatBytes(render.size)} · ${render.draft ? t('draftBadge') : t('finalBadge')}`
              : t('renderDone'),
          });
        } else {
          setNotice({ tone: 'error', text: `${t('renderFailed')}: ${envelope.error?.message ?? t('unknownError')}` });
        }
      } catch (error) {
        setNotice({ tone: 'error', text: `${t('renderFailed')}: ${error instanceof Error ? error.message : String(error)}` });
      } finally {
        setBusy(null);
      }
    };

    const runImport = async (): Promise<void> => {
      if (busy !== null || workspaceId === '') return;
      const rawPath = importPath.trim();
      if (rawPath === '') {
        setNotice({ tone: 'error', text: t('importEmpty') });
        return;
      }
      setBusy('import');
      setNotice(null);
      try {
        const envelope = await bridge.editorCommand(workspaceId, '', 'import', { path: rawPath });
        if (envelope.ok === true && isEditorState(envelope.editor)) {
          setImportPath('');
          applyEditorState(envelope.editor, t('importDone'));
        } else {
          setNotice({ tone: 'error', text: `${t('importFailed')}: ${envelope.error?.message ?? t('unknownError')}` });
        }
      } catch (error) {
        setNotice({ tone: 'error', text: `${t('importFailed')}: ${error instanceof Error ? error.message : String(error)}` });
      } finally {
        setBusy(null);
      }
    };

    const runUpload = async (file: File): Promise<void> => {
      if (busy !== null || workspaceId === '') return;
      setBusy('upload');
      setUploadPercent(0);
      setNotice({ tone: 'info', text: t('uploadProgress').replace('{n}', '0') });
      try {
        const envelope = await bridge.uploadVideo(workspaceId, file, (percent) => {
          setUploadPercent(percent);
          setNotice({ tone: 'info', text: t('uploadProgress').replace('{n}', String(percent)) });
        });
        if (envelope.ok === true && isEditorState(envelope.editor)) {
          applyEditorState(envelope.editor, t('uploadDone'));
        } else {
          setNotice({ tone: 'error', text: `${t('uploadFailed')}: ${envelope.error?.message ?? t('unknownError')}` });
        }
      } catch (error) {
        setNotice({ tone: 'error', text: `${t('uploadFailed')}: ${error instanceof Error ? error.message : String(error)}` });
      } finally {
        setBusy(null);
        setUploadPercent(null);
      }
    };

    const submitRename = async (): Promise<void> => {
      if (busy !== null || project === null) return;
      const value = renameValue.trim();
      if (value === '') {
        setNotice({ tone: 'error', text: t('renameFailed') });
        return;
      }
      setBusy('project_rename');
      setNotice(null);
      try {
        const envelope = await bridge.editorCommand(workspaceId, projectId, 'project_rename', { title: value });
        if (applyEnvelope(envelope, t('renameDone'), t('renameFailed'))) setRenaming(false);
      } catch (error) {
        setNotice({ tone: 'error', text: `${t('renameFailed')}: ${error instanceof Error ? error.message : String(error)}` });
      } finally {
        setBusy(null);
      }
    };

    const deleteCurrentProject = async (): Promise<void> => {
      if (busy !== null || project === null) return;
      if (!confirmDelete) {
        setConfirmDelete(true);
        setNotice({ tone: 'info', text: t('deleteConfirm') });
        return;
      }
      setConfirmDelete(false);
      setBusy('project_delete');
      setNotice(null);
      try {
        const envelope = await bridge.editorCommand(workspaceId, projectId, 'project_delete', {});
        if (envelope.ok === true && isEditorState(envelope.editor)) {
          applyEditorState(envelope.editor, t('deleteDone'));
          setRenaming(false);
        } else {
          setNotice({ tone: 'error', text: `${t('deleteFailed')}: ${envelope.error?.message ?? t('unknownError')}` });
        }
      } catch (error) {
        setNotice({ tone: 'error', text: `${t('deleteFailed')}: ${error instanceof Error ? error.message : String(error)}` });
      } finally {
        setBusy(null);
      }
    };

    const applyCrop = async (): Promise<void> => {
      await runCommand('style_set', { format, draft, subtitles, cropX, cropY }, t('cropSaved'), t('cropFailed'));
    };

    const beginCutDrag = (event: React.PointerEvent<HTMLElement>, index: number, mode: 'move' | 'start' | 'end'): void => {
      if (!canEdit || project === null) return;
      event.preventDefault();
      event.stopPropagation();
      const lane = event.currentTarget.closest('.dsh-ve-cut-lane') as HTMLElement | null;
      if (lane === null) return;
      const width = lane.getBoundingClientRect().width;
      const originX = event.clientX;
      const cut = project.cuts[index];
      if (cut === undefined || width <= 0) return;
      const duration = project.media.duration;
      let latest = { start: cut.start, end: cut.end };
      const applyDelta = (clientX: number): { start: number; end: number } => {
        const delta = ((clientX - originX) / width) * duration;
        const minLen = 0.05;
        if (mode === 'move') {
          const len = cut.end - cut.start;
          const start = Math.max(0, Math.min(duration - len, cut.start + delta));
          return { start: Math.round(start * 1000) / 1000, end: Math.round((start + len) * 1000) / 1000 };
        }
        if (mode === 'start') {
          const start = Math.max(0, Math.min(cut.end - minLen, cut.start + delta));
          return { start: Math.round(start * 1000) / 1000, end: cut.end };
        }
        const end = Math.max(cut.start + minLen, Math.min(duration, cut.end + delta));
        return { start: cut.start, end: Math.round(end * 1000) / 1000 };
      };
      const onMove = (moveEvent: PointerEvent): void => {
        latest = applyDelta(moveEvent.clientX);
        setDragCut({ index, mode, ...latest });
      };
      const finish = (): void => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        setDragCut(null);
      };
      const onUp = (): void => {
        finish();
        if (Math.abs(latest.start - cut.start) > 0.004 || Math.abs(latest.end - cut.end) > 0.004) {
          void runCommand('cut_update', { index: index + 1, start: latest.start, end: latest.end }, t('cutUpdated'), t('cutUpdateFailed'));
        }
      };
      const onCancel = (): void => { finish(); };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      setDragCut({ index, mode, start: cut.start, end: cut.end });
    };

    const switchProject = (nextId: string): void => {
      if (busy !== null || nextId === projectId) return;
      loadSeqRef.current += 1;
      previousProjectIdRef.current = '';
      setEditor(null);
      setProjectId(nextId);
      setNotice(null);
      setLoadError('');
      setLoadStatus('loading');
      setMarkIn(null);
      setMarkOut(null);
      setViewSource('source');
      setCurrentTime(0);
      setVideoError(false);
      setRenaming(false);
      setConfirmDelete(false);
      pendingSeekRef.current = null;
      void load(nextId);
    };

    const subtitleLabel = (mode: string): string => {
      if (mode === 'burn') return t('subsBurn');
      if (mode === 'srt') return t('subsSrt');
      return t('subsOff');
    };

    const metaLine = project !== null
      ? `${formatClock(project.media.duration)} · ${project.media.width}×${project.media.height} · ${project.media.fps > 0 ? `${Number.isInteger(project.media.fps) ? project.media.fps : project.media.fps.toFixed(1)} fps · ` : ''}${project.media.hasAudio ? t('withAudio') : t('noAudio')}`
      : '';

    const runtimeBadge: { tone: 'ok' | 'info' | 'error'; text: string } | null = (() => {
      const runtime = editor?.runtime;
      if (runtime === undefined) return null;
      const log = runtime.asr.logFile;
      if (runtime.asr.state === 'error') {
        return { tone: 'error', text: t('runtimeAsrError').replace('{error}', runtime.asr.error ?? t('unknownError')).replace('{file}', log) };
      }
      if (runtime.asr.state === 'provisioning') {
        return { tone: 'info', text: t('runtimeProvisioning').replace('{file}', log) };
      }
      if (runtime.asr.state === 'not_installed') {
        return {
          tone: 'info',
          text: (runtime.ffmpeg === 'missing' ? t('runtimeFirstRun') : t('runtimeAsrNotInstalled')).replace('{file}', log),
        };
      }
      if (runtime.ffmpeg === 'missing') return { tone: 'info', text: t('runtimeFfmpegMissing') };
      return { tone: 'ok', text: t('runtimeReady') };
    })();

    React.useEffect(() => {
      const onKey = (event: KeyboardEvent): void => {
        if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 'z') return;
        const target = event.target as HTMLElement | null;
        if (target !== null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
        if (busy !== null || editor === null || project === null) return;
        const redo = event.shiftKey;
        const count = redo ? (editor.history?.redoCount ?? 0) : (editor.history?.undoCount ?? 0);
        if (count === 0) return;
        event.preventDefault();
        void runCommand(redo ? 'redo' : 'undo', {}, redo ? t('redoDone') : t('undoDone'), redo ? t('redoFailed') : t('undoFailed'));
      };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    });

    const displayCuts: readonly EditorCut[] = project !== null && dragCut !== null
      ? project.cuts.map((cut, index) => index === dragCut.index ? { ...cut, start: dragCut.start, end: dragCut.end } : cut)
      : (project?.cuts ?? []);
    const displayKeep = project !== null ? computeKeepSegments(project.media.duration, displayCuts) : [];
    const displayKeepDuration = displayKeep.reduce((sum, segment) => sum + (segment.end - segment.start), 0);
    const historyUndo = editor?.history?.undoCount ?? 0;
    const historyRedo = editor?.history?.redoCount ?? 0;

    return (
      <div className="dsh-ve-root">
        <style>{CSS}</style>
        <div className="dsh-ve-inner dsh-ve-editor">
          <div className="dsh-ve-head">
            <div>
              <h2 className="dsh-ve-title">{t('title')}</h2>
              <p className="dsh-ve-subtitle">{t('viewSubtitle')}</p>
            </div>
            <div className="dsh-ve-head-actions">
              <span className="dsh-ve-badge">{t('enabledBadge')}</span>
              <button
                type="button"
                className="dsh-ve-btn dsh-ve-btn-small"
                disabled={busy !== null || workspaceId === ''}
                onClick={() => void load(projectId, { silent: true, noticeOnSuccess: t('refreshDone') })}
              >
                {t('refresh')}
              </button>
              <button
                type="button"
                className="dsh-ve-btn dsh-ve-btn-small"
                disabled={busy !== null || sessionId === ''}
                onClick={() => void disableProject()}
              >
                {t('disableProject')}
              </button>
            </div>
          </div>

          {loadStatus === 'error' && editor !== null ? (
            <div className="dsh-ve-alert" role="alert">
              <div className="dsh-ve-alert-text">
                <span className="dsh-ve-alert-title">{t('loadErrorTitle')}</span>
                {loadError !== '' ? <span className="dsh-ve-alert-detail">{loadError}</span> : null}
              </div>
              <button
                type="button"
                className="dsh-ve-btn dsh-ve-btn-small"
                disabled={busy !== null}
                onClick={() => void load(projectId, { silent: true, noticeOnSuccess: t('refreshDone') })}
              >
                {t('retry')}
              </button>
            </div>
          ) : null}

          {notice !== null ? (
            <p className={`dsh-ve-notice dsh-ve-notice-${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
              {notice.text}
            </p>
          ) : null}

          {runtimeBadge !== null ? (
            <p className={`dsh-ve-runtime dsh-ve-runtime-${runtimeBadge.tone}`} role="status">{runtimeBadge.text}</p>
          ) : null}

          <input
            ref={fileInputRef}
            type="file"
            accept="video/*,.mkv,.mov,.webm,.m4v"
            style={{ display: 'none' }}
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file !== undefined) void runUpload(file);
            }}
          />

          {editor === null ? (
            loadStatus === 'loading' ? (
              <section className="dsh-ve-card">
                <p className="dsh-ve-note" role="status">{t('loadingEditor')}</p>
              </section>
            ) : loadStatus === 'error' ? (
              <div className="dsh-ve-alert" role="alert">
                <div className="dsh-ve-alert-text">
                  <span className="dsh-ve-alert-title">{t('loadErrorTitle')}</span>
                  {loadError !== '' ? <span className="dsh-ve-alert-detail">{loadError}</span> : null}
                </div>
                <button
                  type="button"
                  className="dsh-ve-btn dsh-ve-btn-small"
                  disabled={busy !== null}
                  onClick={() => void load(projectId)}
                >
                  {t('retry')}
                </button>
              </div>
            ) : null
          ) : project === null ? (
            <section className="dsh-ve-card">
              <h3>{t('noVideoTitle')}</h3>
              <p>{t('noVideoBody')}</p>
              <label className="dsh-ve-field dsh-ve-field-compact">
                <span className="dsh-ve-field-label">{t('importLabel')}</span>
                <input
                  type="text"
                  className="dsh-ve-select"
                  value={importPath}
                  placeholder={t('importPlaceholder')}
                  disabled={busy !== null}
                  onChange={(event) => setImportPath(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void runImport();
                    }
                  }}
                />
              </label>
              <div className="dsh-ve-actions" style={{ marginBottom: 0 }}>
                <button
                  type="button"
                  className="dsh-ve-btn dsh-ve-btn-primary"
                  disabled={busy !== null || workspaceId === ''}
                  onClick={() => void runImport()}
                >
                  {busy === 'import' ? t('importing') : t('importAction')}
                </button>
                <button
                  type="button"
                  className="dsh-ve-btn"
                  disabled={busy !== null || workspaceId === ''}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {busy === 'upload' ? t('uploading') : t('uploadButton')}
                </button>
              </div>
              <p className="dsh-ve-note">{t('uploadHint')}</p>
            </section>
          ) : (
            <>
              <div className="dsh-ve-toolbar">
                <div className="dsh-ve-toolbar-project">
                  <span className="dsh-ve-toolbar-label">{t('projectLabel')}</span>
                  {renaming ? (
                    <input
                      type="text"
                      className="dsh-ve-select dsh-ve-toolbar-select"
                      value={renameValue}
                      aria-label={t('renameLabel')}
                      disabled={busy !== null}
                      onChange={(event) => setRenameValue(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') { event.preventDefault(); void submitRename(); }
                        if (event.key === 'Escape') setRenaming(false);
                      }}
                    />
                  ) : editor.projects.length > 1 ? (
                    <select
                      className="dsh-ve-select dsh-ve-toolbar-select"
                      value={project.id}
                      disabled={busy !== null}
                      aria-label={t('projectLabel')}
                      onChange={(event) => switchProject(event.target.value)}
                    >
                      {editor.projects.map((item) => (
                        <option key={item.id} value={item.id}>
                          {`${item.title} · ${formatClock(item.duration)}`}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="dsh-ve-project-title">{project.title}</span>
                  )}
                </div>
                <span className="dsh-ve-meta">{metaLine}</span>
              </div>
              <div className="dsh-ve-btn-row dsh-ve-project-actions">
                {renaming ? (
                  <>
                    <button type="button" className="dsh-ve-btn dsh-ve-btn-small dsh-ve-btn-primary" disabled={busy !== null || renameValue.trim() === ''} onClick={() => void submitRename()}>
                      {t('renameSave')}
                    </button>
                    <button type="button" className="dsh-ve-btn dsh-ve-btn-small" disabled={busy !== null} onClick={() => setRenaming(false)}>
                      {t('renameCancel')}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="dsh-ve-btn dsh-ve-btn-small"
                    disabled={busy !== null}
                    onClick={() => {
                      setRenameValue(project.title);
                      setRenaming(true);
                      setConfirmDelete(false);
                    }}
                  >
                    {t('renameProject')}
                  </button>
                )}
                <button
                  type="button"
                  className={confirmDelete ? 'dsh-ve-btn dsh-ve-btn-small dsh-ve-btn-danger' : 'dsh-ve-btn dsh-ve-btn-small'}
                  disabled={busy !== null}
                  onClick={() => void deleteCurrentProject()}
                >
                  {confirmDelete ? t('deleteConfirm') : t('deleteProject')}
                </button>
                <button
                  type="button"
                  className="dsh-ve-btn dsh-ve-btn-small"
                  disabled={busy !== null || historyUndo === 0}
                  title={t('historyHint')}
                  onClick={() => void runCommand('undo', {}, t('undoDone'), t('undoFailed'))}
                >
                  {t('undo')}
                </button>
                <button
                  type="button"
                  className="dsh-ve-btn dsh-ve-btn-small"
                  disabled={busy !== null || historyRedo === 0}
                  title={t('historyHint')}
                  onClick={() => void runCommand('redo', {}, t('redoDone'), t('redoFailed'))}
                >
                  {t('redo')}
                </button>
                <button
                  type="button"
                  className="dsh-ve-btn dsh-ve-btn-small"
                  disabled={busy !== null}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {busy === 'upload' ? t('uploading') : t('uploadButton')}
                </button>
              </div>
              <div className="dsh-ve-source-line">
                <span className="dsh-ve-meta">{t('sourcePath')}</span>
                <span className="dsh-ve-mono">{project.sourcePath}</span>
              </div>

              <div className="dsh-ve-editor-grid">
                <div className="dsh-ve-col">
                  <section className="dsh-ve-card">
                    <div className="dsh-ve-card-head">
                      <h3>{t('previewTitle')}</h3>
                      <div className="dsh-ve-seg" role="group" aria-label={t('previewTitle')}>
                        <button
                          type="button"
                          className={effView === 'source' ? 'dsh-ve-seg-btn dsh-ve-seg-btn-active' : 'dsh-ve-seg-btn'}
                          aria-pressed={effView === 'source'}
                          disabled={busy === 'render'}
                          onClick={() => switchView('source')}
                        >
                          {t('viewSource')}
                        </button>
                        <button
                          type="button"
                          className={effView === 'output' ? 'dsh-ve-seg-btn dsh-ve-seg-btn-active' : 'dsh-ve-seg-btn'}
                          aria-pressed={effView === 'output'}
                          disabled={project.lastRender === null || busy === 'render'}
                          title={project.lastRender === null ? t('outputUnavailable') : undefined}
                          onClick={() => switchView('output')}
                        >
                          {t('viewOutput')}
                        </button>
                      </div>
                    </div>
                    <div className="dsh-ve-video-wrap">
                      <video
                        key={`${project.id}-${effView}-${videoKey}-${previewUrl ?? 'loading'}`}
                        ref={videoRef}
                        className="dsh-ve-video"
                        src={previewUrl ?? undefined}
                        controls
                        preload="metadata"
                        onLoadedMetadata={(event) => {
                          setVideoError(false);
                          const pending = pendingSeekRef.current;
                          if (pending !== null) {
                            pendingSeekRef.current = null;
                            try {
                              const max = Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : pending;
                              event.currentTarget.currentTime = Math.max(0, Math.min(pending, Math.max(0, max - 0.01)));
                            } catch {
                              // Seeking before the media is ready is non-fatal.
                            }
                            setCurrentTime(pending);
                          }
                        }}
                        onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
                        onError={() => setVideoError(true)}
                      />
                      {previewLoading ? (
                        <div className="dsh-ve-video-loading" role="status">{t('loadingPreview')}</div>
                      ) : null}
                    </div>
                    <div className="dsh-ve-time-row">
                      <span className="dsh-ve-mono">{`${formatClock(currentTime)} / ${formatClock(effectiveDuration)}`}</span>
                      {previewMode === 'stream' || previewMode === 'blob' ? (
                        <span className={`dsh-ve-preview-mode ${previewMode === 'stream' ? 'dsh-ve-preview-mode-stream' : ''}`}>
                          {previewMode === 'stream' ? t('streamBadge') : t('blobBadge')}
                        </span>
                      ) : null}
                      <span className="dsh-ve-meta">{effView === 'source' ? t('viewSource') : t('viewOutput')}</span>
                    </div>
                    <div className="dsh-ve-tracks" aria-label={t('timelineLabel')}>
                      <div className="dsh-ve-track-row">
                        <span className="dsh-ve-track-label">{t('trackVideo')}</span>
                        <div
                          className="dsh-ve-track-lane dsh-ve-video-lane"
                          onClick={(event) => {
                            if (effView !== 'source') return;
                            const rect = event.currentTarget.getBoundingClientRect();
                            const ratio = rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0;
                            seekTo(Math.max(0, Math.min(1, ratio)) * project.media.duration);
                          }}
                        >
                          {displayKeep.map((segment, index) => (
                            <span
                              key={`keep-${index}`}
                              className="dsh-ve-tl-keep"
                              style={{
                                left: `${(segment.start / project.media.duration) * 100}%`,
                                width: `${((segment.end - segment.start) / project.media.duration) * 100}%`,
                              }}
                            />
                          ))}
                          {displayCuts.map((cut) => (
                            <span
                              key={`cut-${cut.id}`}
                              className="dsh-ve-tl-cut"
                              style={{
                                left: `${(cut.start / project.media.duration) * 100}%`,
                                width: `${((cut.end - cut.start) / project.media.duration) * 100}%`,
                              }}
                            />
                          ))}
                          {effView === 'source' ? (
                            <span className="dsh-ve-track-playhead" style={{ left: `${Math.max(0, Math.min(1, currentTime / project.media.duration)) * 100}%` }} />
                          ) : null}
                        </div>
                      </div>
                      <div className="dsh-ve-track-row">
                        <span className="dsh-ve-track-label">{t('trackCuts')}</span>
                        <div
                          className="dsh-ve-track-lane dsh-ve-cut-lane"
                          onClick={(event) => {
                            if (effView !== 'source') return;
                            const rect = event.currentTarget.getBoundingClientRect();
                            const ratio = rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0;
                            seekTo(Math.max(0, Math.min(1, ratio)) * project.media.duration);
                          }}
                        >
                          {displayCuts.map((cut, index) => (
                            <span
                              key={cut.id}
                              className={dragCut?.index === index ? 'dsh-ve-cut-block dsh-ve-cut-block-active' : 'dsh-ve-cut-block'}
                              style={{
                                left: `${(cut.start / project.media.duration) * 100}%`,
                                width: `${((cut.end - cut.start) / project.media.duration) * 100}%`,
                              }}
                              title={`${formatClock(cut.start)} – ${formatClock(cut.end)}`}
                              onPointerDown={(event) => beginCutDrag(event, index, 'move')}
                              onClick={(event) => event.stopPropagation()}
                            >
                              <span
                                className="dsh-ve-cut-handle dsh-ve-cut-handle-left"
                                aria-hidden="true"
                                onPointerDown={(event) => beginCutDrag(event, index, 'start')}
                              />
                              <span className="dsh-ve-cut-block-label">{index + 1}</span>
                              <span
                                className="dsh-ve-cut-handle dsh-ve-cut-handle-right"
                                aria-hidden="true"
                                onPointerDown={(event) => beginCutDrag(event, index, 'end')}
                              />
                            </span>
                          ))}
                          {effView === 'source' ? (
                            <span className="dsh-ve-track-playhead" style={{ left: `${Math.max(0, Math.min(1, currentTime / project.media.duration)) * 100}%` }} />
                          ) : null}
                        </div>
                      </div>
                      <div className="dsh-ve-track-row">
                        <span className="dsh-ve-track-label">{t('trackSubs')}</span>
                        <div
                          className="dsh-ve-track-lane dsh-ve-subs-lane"
                          onClick={(event) => {
                            if (effView !== 'source') return;
                            const rect = event.currentTarget.getBoundingClientRect();
                            const ratio = rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0;
                            seekTo(Math.max(0, Math.min(1, ratio)) * project.media.duration);
                          }}
                        >
                          {project.transcript === null || project.transcript.cues.length === 0 ? (
                            <span className="dsh-ve-track-empty">{t('subtitleTrackEmpty')}</span>
                          ) : (
                            project.transcript.cues.map((cue, index) => (
                              <span
                                key={index}
                                className="dsh-ve-cue-block"
                                style={{
                                  left: `${(cue.start / project.media.duration) * 100}%`,
                                  width: `${Math.max(0.25, ((cue.end - cue.start) / project.media.duration) * 100)}%`,
                                }}
                                title={`${formatClock(cue.start)} · ${cue.text.replace(/\n/g, ' ')}`}
                              />
                            ))
                          )}
                          {effView === 'source' ? (
                            <span className="dsh-ve-track-playhead" style={{ left: `${Math.max(0, Math.min(1, currentTime / project.media.duration)) * 100}%` }} />
                          ) : null}
                        </div>
                      </div>
                    </div>
                    <div className="dsh-ve-tracks-ruler dsh-ve-meta">
                      <span>0:00</span>
                      <span>{`${t('trackCuts')}: ${displayCuts.length} · ${t('keepSummary')}: ${formatClock(displayKeepDuration)}`}</span>
                      <span>{formatClock(project.media.duration)}</span>
                    </div>
                    {videoError ? (
                      <div className="dsh-ve-row-message">
                        <p className="dsh-ve-note dsh-ve-hint-error" role="alert">{t('videoError')}</p>
                        <button
                          type="button"
                          className="dsh-ve-btn dsh-ve-btn-small"
                          onClick={() => {
                            setVideoError(false);
                            setPreviewAttempt((value) => value + 1);
                          }}
                        >
                          {t('retryPreview')}
                        </button>
                      </div>
                    ) : null}
                    <p className="dsh-ve-note">{effView === 'source' ? t('sourceTimelineHint') : t('outputTimelineHint')}</p>
                  </section>

                  <section className="dsh-ve-card">
                    <h3>{t('editTitle')}</h3>
                    {effView !== 'source' ? (
                      <p className="dsh-ve-note">{t('outputTimelineHint')}</p>
                    ) : (
                      <>
                        <div className="dsh-ve-marks">
                          <div className="dsh-ve-mark">
                            <span className="dsh-ve-mark-label">{t('markIn')}</span>
                            <span className="dsh-ve-mark-value">{markIn !== null ? formatClock(markIn) : '—'}</span>
                          </div>
                          <div className="dsh-ve-mark">
                            <span className="dsh-ve-mark-label">{t('markOut')}</span>
                            <span className="dsh-ve-mark-value">{markOut !== null ? formatClock(markOut) : '—'}</span>
                          </div>
                          <div className="dsh-ve-mark-range">
                            <span className="dsh-ve-mark-label">{t('rangeLabel')}</span>
                            <span className="dsh-ve-mono">{markIn !== null && markOut !== null ? `${formatClock(markIn)} – ${formatClock(markOut)}` : t('noMarks')}</span>
                          </div>
                        </div>
                        <div className="dsh-ve-actions">
                          <button type="button" className="dsh-ve-btn dsh-ve-btn-small" disabled={!canEdit} onClick={() => markAtCursor('in')}>
                            {`${t('markIn')} = ${formatClock(currentTime)}`}
                          </button>
                          <button type="button" className="dsh-ve-btn dsh-ve-btn-small" disabled={!canEdit} onClick={() => markAtCursor('out')}>
                            {`${t('markOut')} = ${formatClock(currentTime)}`}
                          </button>
                          <button
                            type="button"
                            className="dsh-ve-btn dsh-ve-btn-small"
                            disabled={busy !== null || (markIn === null && markOut === null)}
                            onClick={() => {
                              setMarkIn(null);
                              setMarkOut(null);
                            }}
                          >
                            {t('clearMarks')}
                          </button>
                        </div>
                        {markIn !== null && markOut !== null && markOut <= markIn ? (
                          <p className="dsh-ve-hint-error" role="status">{t('marksInvalid')}</p>
                        ) : null}
                        <div className="dsh-ve-actions">
                          <button
                            type="button"
                            className="dsh-ve-btn dsh-ve-btn-primary"
                            disabled={!canEdit || !rangeValid}
                            onClick={() =>
                              void runCommand(
                                'cut_add',
                                { start: markIn, end: markOut, why: 'выбрано во вкладке' },
                                t('cutAdded'),
                                t('cutFailed'),
                                () => {
                                  setMarkIn(null);
                                  setMarkOut(null);
                                },
                              )
                            }
                          >
                            {busy === 'cut_add' ? t('working') : t('cutRange')}
                          </button>
                          <button
                            type="button"
                            className="dsh-ve-btn"
                            disabled={!canEdit || !rangeValid}
                            onClick={() => void keepOnlyRange()}
                          >
                            {busy === 'keep_only' ? t('working') : t('keepOnly')}
                          </button>
                          <button
                            type="button"
                            className="dsh-ve-btn"
                            disabled={busy !== null || !rangeValid || sessionId === ''}
                            onClick={() => void sendSelectionRange()}
                          >
                            {t('sendSelectionRange')}
                          </button>
                        </div>
                      </>
                    )}

                    <div className="dsh-ve-cuts-head">
                      <h4>{t('cutsLabel')}</h4>
                      <div className="dsh-ve-btn-row">
                        {project.transcript !== null ? (
                          <button
                            type="button"
                            className="dsh-ve-btn dsh-ve-btn-small"
                            disabled={busy !== null}
                            onClick={() => void suggestCuts()}
                          >
                            {t('suggestCuts')}
                          </button>
                        ) : null}
                        {project.cuts.length > 0 ? (
                          <button
                            type="button"
                            className="dsh-ve-btn dsh-ve-btn-small"
                            disabled={busy !== null}
                            onClick={() => void runCommand('cut_clear', {}, t('cutsCleared'), t('cutFailed'))}
                          >
                            {t('clearCuts')}
                          </button>
                        ) : null}
                      </div>
                    </div>
                    {project.cuts.length === 0 ? (
                      <p className="dsh-ve-note">{t('noCuts')}</p>
                    ) : (
                      <ul className="dsh-ve-cut-list">
                        {project.cuts.map((cut, index) => (
                          <li key={cut.id} className="dsh-ve-cut-row">
                            <span className="dsh-ve-mono">{`${formatClock(cut.start)} – ${formatClock(cut.end)}`}</span>
                            <span className="dsh-ve-cut-why">{cut.why}</span>
                            <button
                              type="button"
                              className="dsh-ve-icon-btn"
                              disabled={busy !== null}
                              aria-label={`${t('removeCut')} ${index + 1}`}
                              title={`${t('removeCut')} ${index + 1}`}
                              onClick={() =>
                                void runCommand('cut_remove', { index: index + 1 }, t('cutRemoved'), t('cutFailed'))
                              }
                            >
                              ×
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="dsh-ve-note">{`${t('keepSummary')}: ${project.keepSegments.length} · ${formatClock(project.outputDuration)}`}</p>
                    {project.cuts.length > 0 && project.keepSegments.length > 0 ? (
                      <div className="dsh-ve-chips">
                        {project.keepSegments.map((segment, index) => (
                          <span key={index} className="dsh-ve-chip dsh-ve-mono">{`${formatClock(segment.start)} – ${formatClock(segment.end)}`}</span>
                        ))}
                      </div>
                    ) : null}
                  </section>
                </div>

                <div className="dsh-ve-col">
                  <section className="dsh-ve-card">
                    <h3>{t('renderTitle')}</h3>
                    <label className="dsh-ve-field dsh-ve-field-compact">
                      <span className="dsh-ve-field-label">{t('formatLabel')}</span>
                      <select
                        className="dsh-ve-select dsh-ve-select-compact"
                        value={format}
                        disabled={busy !== null}
                        onChange={(event) => setFormat(event.target.value as EditorSettings['format'])}
                      >
                        <option value="source">{t('formatSource')}</option>
                        <option value="landscape">{t('formatLandscape')}</option>
                        <option value="vertical">{t('formatVertical')}</option>
                        <option value="square">{t('formatSquare')}</option>
                      </select>
                    </label>
                    <div className="dsh-ve-crop">
                      <h4>{t('cropTitle')}</h4>
                      {format === 'source' ? (
                        <p className="dsh-ve-note">{t('cropUnavailable')}</p>
                      ) : (
                        <>
                          <label className="dsh-ve-crop-row">
                            <span>{`${t('cropX')}: ${cropX > 0 ? '+' : ''}${cropX}%`}</span>
                            <input
                              type="range"
                              min={-50}
                              max={50}
                              step={1}
                              value={cropX}
                              disabled={busy !== null}
                              onChange={(event) => setCropX(Number(event.target.value))}
                            />
                          </label>
                          <label className="dsh-ve-crop-row">
                            <span>{`${t('cropY')}: ${cropY > 0 ? '+' : ''}${cropY}%`}</span>
                            <input
                              type="range"
                              min={-50}
                              max={50}
                              step={1}
                              value={cropY}
                              disabled={busy !== null}
                              onChange={(event) => setCropY(Number(event.target.value))}
                            />
                          </label>
                          <div className="dsh-ve-btn-row">
                            <button
                              type="button"
                              className="dsh-ve-btn dsh-ve-btn-small"
                              disabled={busy !== null}
                              onClick={() => void applyCrop()}
                            >
                              {t('cropApply')}
                            </button>
                            <button
                              type="button"
                              className="dsh-ve-btn dsh-ve-btn-small"
                              disabled={busy !== null || (cropX === 0 && cropY === 0)}
                              onClick={() => { setCropX(0); setCropY(0); }}
                            >
                              {t('cropCenter')}
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                    <label className="dsh-ve-check">
                      <input
                        type="checkbox"
                        checked={draft}
                        disabled={busy !== null}
                        onChange={(event) => setDraft(event.target.checked)}
                      />
                      <span>{t('draftLabel')}</span>
                    </label>
                    <label className="dsh-ve-field dsh-ve-field-compact">
                      <span className="dsh-ve-field-label">{t('subtitlesLabel')}</span>
                      <select
                        className="dsh-ve-select dsh-ve-select-compact"
                        value={subtitles}
                        disabled={busy !== null}
                        onChange={(event) => setSubtitles(event.target.value as EditorSettings['subtitles'])}
                      >
                        <option value="off">{t('subsOff')}</option>
                        <option value="srt">{t('subsSrt')}</option>
                        <option value="burn">{t('subsBurn')}</option>
                      </select>
                    </label>
                    {subtitles === 'burn' && project.transcript === null ? (
                      <p className="dsh-ve-note">{t('burnNeedTranscript')}</p>
                    ) : null}
                    {effectiveSubtitleStyle !== null ? (
                      <p className="dsh-ve-meta">
                        {`${t('styleInfo')}: ${effectiveSubtitleStyle.fontName} · ${effectiveSubtitleStyle.fontSize} px · ${effectiveSubtitleStyle.textColor}${effectiveSubtitleStyle.bold ? ' · bold' : ''}${project.style === null ? ` · ${t('styleDefault')}` : ''}`}
                      </p>
                    ) : null}
                    <div className="dsh-ve-actions" style={{ marginTop: 10, marginBottom: 0 }}>
                      <button
                        type="button"
                        className="dsh-ve-btn dsh-ve-btn-primary"
                        disabled={busy !== null || workspaceId === '' || (subtitles === 'burn' && project.transcript === null)}
                        onClick={() => void runRender()}
                      >
                        {busy === 'render' ? t('rendering') : draft ? t('renderDraft') : t('renderFinal')}
                      </button>
                    </div>
                    {project.lastRender !== null ? (
                      <div className="dsh-ve-render-info">
                        <h4>{t('lastRenderTitle')}</h4>
                        <div className="dsh-ve-meta">
                          {`${project.lastRender.width}×${project.lastRender.height} · ${formatClock(project.lastRender.duration)} · ${formatBytes(project.lastRender.size)} · ${project.lastRender.draft ? t('draftBadge') : t('finalBadge')} · ${project.lastRender.format} · ${subtitleLabel(project.lastRender.subtitles)}`}
                        </div>
                        <div className="dsh-ve-render-path dsh-ve-mono">{project.lastRender.absolutePath}</div>
                        <button type="button" className="dsh-ve-btn dsh-ve-btn-small" disabled={busy === 'render'} onClick={() => switchView('output')}>
                          {t('openOutput')}
                        </button>
                      </div>
                    ) : (
                      <p className="dsh-ve-note">{t('noRender')}</p>
                    )}
                  </section>

                  <section className="dsh-ve-card">
                    <h3>{t('transcriptTitle')}</h3>
                    {project.transcript === null ? (
                      <>
                        <p className="dsh-ve-note">{t('transcriptEmpty')}</p>
                        <div className="dsh-ve-actions" style={{ marginTop: 10, marginBottom: 0 }}>
                          <button
                            type="button"
                            className="dsh-ve-btn dsh-ve-btn-small"
                            disabled={busy !== null || workspaceId === ''}
                            onClick={() => void runCommand('transcribe', {}, t('transcribeDone'), t('transcribeFailed'))}
                          >
                            {busy === 'transcribe' ? t('transcribing') : t('transcribe')}
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <p className="dsh-ve-meta">
                          {`${project.transcript.lang} · ${project.transcript.source} · ${project.transcript.wordsCount} ${t('wordsCount')}`}
                        </p>
                        <p className="dsh-ve-note">{t('transcriptClickHint')}</p>
                        <div className="dsh-ve-cues">
                          {project.transcript.cues.map((cue, index) => (
                            <button key={index} type="button" className="dsh-ve-cue" onClick={() => seekTo(cue.start)}>
                              <span className="dsh-ve-cue-time dsh-ve-mono">{formatClock(cue.start)}</span>
                              <span className="dsh-ve-cue-text">{cue.text}</span>
                            </button>
                          ))}
                        </div>
                        {project.transcript.text !== '' ? (
                          <details className="dsh-ve-details">
                            <summary>{t('fullText')}</summary>
                            <p>{project.transcript.text}</p>
                          </details>
                        ) : null}
                      </>
                    )}
                  </section>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    );
  };
}

export interface ClientPlugin {
  readonly name: string;
  readonly inject: readonly string[];
  apply(ctx: unknown): void;
}

const plugin: ClientPlugin = {
  name: 'video-editor',
  inject: ['slots'],
  apply(ctx: unknown): void {
    const context = ctx as {
      slots?: SlotsLike;
      locale?: LocaleServiceLike | null;
      get?: (name: string) => unknown;
      effect?: (callback: () => unknown, label?: string) => unknown;
    };
    const slots =
      context.slots ??
      (typeof context.get === 'function' ? (context.get('slots') as SlotsLike | undefined) : undefined);
    if (slots === undefined || typeof slots.inject !== 'function' || typeof slots.register !== 'function') {
      throw new Error('Video Editor client: slots service is unavailable');
    }
    const locale =
      (typeof context.get === 'function' ? (context.get('locale') as LocaleServiceLike | undefined) : undefined) ??
      context.locale ??
      null;
    const effect = typeof context.effect === 'function' ? context.effect.bind(context) : (cb: () => unknown) => cb();

    if (locale !== null && typeof locale.register === 'function') {
      try {
        const disposers: Array<(() => void) | void> = [];
        disposers.push(locale.register(NS, 'ru', DICT.ru));
        disposers.push(locale.register(NS, 'en', DICT.en));
        effect(() => () => {
          for (const dispose of disposers) {
            if (typeof dispose === 'function') {
              try { dispose(); } catch { /* best-effort */ }
            }
          }
        }, 'video-editor: locale');
      } catch {
        // Local dictionaries in the closure still work if locale registration is refused.
      }
    }

    const t = createTranslator(locale);
    const bridge = createBridge(slots, t);
    const View = makeView(bridge, t);
    const Probe = makeProbe(bridge);
    const PanelIcon = makePanelIcon();
    const PanelPage = makePanelPage(bridge, t);
    bridge.setView(View);

    effect(() => {
      bridge.start();
      return () => bridge.dispose();
    }, 'video-editor: bridge');

    // The plugin's own global page in the left sidebar: always present while the
    // plugin is active, independent of the currently open project.
    effect(
      () =>
        slots.inject('sidebar.panellist', () =>
          slots.register(
            {
              name: 'sidebar.panellist',
              id: TAB_ID,
              order: PANEL_ORDER,
              label: () => t('panel'),
            },
            PanelIcon,
          ),
        ),
      'video-editor: sidebar panel icon',
    );
    effect(
      () =>
        slots.inject('main', () =>
          slots.register({ name: 'main', key: TAB_ID }, PanelPage),
        ),
      'video-editor: sidebar panel page',
    );

    effect(
      () =>
        slots.inject('conversation.input.dock', () =>
          slots.register(
            { name: 'conversation.input.dock', id: PROBE_ID, order: 0 },
            Probe,
          ),
        ),
      'video-editor: probe',
    );
  },
};

export default plugin;

import '@fontsource-variable/manrope'
import '@fontsource/ibm-plex-mono/400.css'
import './ui/style.css'
import './ui/studio.css'
import './ui/workspace.css'
import './ui/coach.css'
import './ui/opponents.css'
import './ui/training.css'
import './ui/review.css'
import { createRoot } from 'react-dom/client'
import { lazy, Suspense, useEffect, useState, type CSSProperties } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { useShallow } from 'zustand/react/shallow'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  Activity, BarChart3, BookOpen, BrainCircuit, ChevronRight, CircleHelp, Crosshair, GitCompare,
  Flag, FolderClock, LayoutGrid, Maximize, Minus, PanelLeftClose, PanelLeftOpen, Plus, Search, Settings, Square, Upload,
  Cpu, FlaskConical, GitBranch, GraduationCap, Power, ScanSearch, Swords, Wrench, X, type LucideIcon,
} from 'lucide-react'
import { flush, loadWorkspace, useLab } from './core/store'
import { pause } from './core/game'
import { stopAllEngines, stopCalculations } from './core/engine'
import { startGameRuntime } from './core/game-runtime'
import { forkGame } from './core/workbench'
import type { Game, Route } from './core/types'
import { Dialog, en, IconButton, useHotkey } from './ui/common'
import { Dashboard } from './features/Dashboard'
import { GamePage } from './features/GamePage'
import { GameSetup } from './features/GameSetup'
import { AiCoachDrawer, AiCoachPage, currentCoachContext, openCoach, openCoachPage, stopCoach } from './features/AiCoach'
import { AnalysisPage } from './features/AnalysisPage'
import { OpeningsPage } from './features/OpeningsPage'
import { EndgamesPage, TacticsPage } from './features/Training'
import { EditorPage } from './features/EditorPage'
import { SettingsPage } from './features/SettingsPage'
import { CoachPage, HistoryPage, StatsPage } from './features/Records'
import { Commands } from './ui/Commands'
import { DeskTabs } from './ui/DeskTabs'
import { ImportPage } from './features/ImportPage'
import { ComparePage } from './features/ComparePage'
import { cancelCalibration, pauseTournaments } from './core/opponent-lab'
const TrainingCenter = lazy(() => import('./features/TrainingCenter').then(module => ({ default: module.TrainingCenter })))
const OpponentLab = lazy(() => import('./features/OpponentLab').then(module => ({ default: module.OpponentLab })))
const EngineHub = lazy(() => import('./features/EngineHub').then(module => ({ default: module.EngineHub })))
const GameReviewPage = lazy(() => import('./features/GameReviewPage').then(module => ({ default: module.GameReviewPage })))

const mainNavigation: [Route, string, string, LucideIcon][] = [
  ['home', 'Обзор', 'Overview', LayoutGrid], ['game', 'Играть', 'Play', Swords], ['analysis', 'Анализ', 'Analysis', Activity],
  ['review', 'Разбор партии', 'Game Review', ScanSearch],
  ['openings', 'Дебюты', 'Openings', BookOpen], ['tactics', 'Тактика', 'Tactics', Crosshair],
  ['endgames', 'Эндшпили', 'Endgames', Flag], ['editor', 'Редактор', 'Editor', Wrench],
  ['training', 'Обучение', 'Training', GraduationCap],
]
const progressNavigation: [Route, string, string, LucideIcon][] = [
  ['coach', 'Тренер', 'Coach', BrainCircuit], ['history', 'История', 'History', FolderClock],
  ['stats', 'Статистика', 'Statistics', BarChart3],
  ['import', 'Импорт', 'Import', Upload], ['compare', 'Сравнение', 'Compare', GitCompare],
  ['engines', 'Движки', 'Engines', Cpu],
  ['opponents', 'Соперники', 'Opponents', FlaskConical],
  ['aiCoach', 'ИИ-тренер', 'AI Coach', BrainCircuit],
]

function App() {
  const { settings, route, go, notice, ready, error, engines, recent } = useLab(useShallow(s => ({
    settings: s.settings, route: s.route, go: s.go, notice: s.notice, ready: s.ready, error: s.error, engines: s.engines, recent: s.desks[0].recent,
  })))
  const config = settings[0]
  const native = isTauri()
  const [setup, setSetup] = useState<string | false>(false)
  const [opponent, setOpponent] = useState<{ game: Game; panel: string; branch?: boolean }>()
  const [help, setHelp] = useState(false)
  const [commands, showCommands] = useState(false)
  const [focus, setFocus] = useState(false)
  const [hidden, setHidden] = useState(document.hidden)
  const reduced = useReducedMotion()
  const look = config.look
  const duration = reduced || hidden ? 0 : look.motion / 100
  const theme = config.theme === 'dark' ? 'Midnight' : config.theme === 'graphite' ? 'Obsidian' : config.theme
  const tr = (ru: string, english: string) => en(config.language, ru, english)
  const openSetup = (fen?: string) => setSetup(typeof fen === 'string' ? fen : '')
  const activeGame = useLab(state => state.games.find(row => row.id === state.active))
  function changeOpponent(panel: string, branch = false) {
    if (!activeGame || activeGame.outcome && !branch) return
    if (activeGame.config.opponent?.concealed && !activeGame.opponentRevealed && !activeGame.outcome) return
    setOpponent({ game: branch ? forkGame(activeGame, activeGame.viewPly ?? activeGame.plies.length, 'Ветка · новый соперник') : activeGame, panel, branch })
  }
  const activeEngineCount = engines.filter(Boolean).length
  const desktop = () => getCurrentWindow()
  const full = () => {
    if (focus) { void concentrate(); return }
    if (native) void desktop().isFullscreen().then(value => desktop().setFullscreen(!value))
    else if (document.fullscreenElement) void document.exitFullscreen()
    else void document.documentElement.requestFullscreen()
  }
  const concentrate = async () => {
    const next = !focus
    try {
      if (native) await desktop().setFullscreen(next)
      else if (next && !document.fullscreenElement) await document.documentElement.requestFullscreen()
      else if (!next && document.fullscreenElement) await document.exitFullscreen()
      setFocus(next)
    } catch (error) { useLab.getState().notify(String(error), 'error') }
  }
  const minimize = () => { if (native) void desktop().minimize() }
  const maximize = () => { if (native) void desktop().toggleMaximize() }
  const stop = async () => {
    stopCoach()
    pauseTournaments()
    cancelCalibration()
    const state = useLab.getState()
    for (const game of state.games) if (game.anchor !== null) state.updateGame(pause(game))
    stopAllEngines()
    try { await flush() } catch { return }
    if (native) await desktop().destroy()
  }
  useHotkey(config.keys.fullscreen, full)
  useHotkey('Escape', () => { if (focus && !document.querySelector('[aria-modal=true]')) void concentrate() })
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        if (!document.querySelector('[aria-modal=true]')) showCommands(true)
      }
    }
    const visibility = () => setHidden(document.hidden)
    window.addEventListener('keydown', keys)
    document.addEventListener('visibilitychange', visibility)
    return () => { window.removeEventListener('keydown', keys); document.removeEventListener('visibilitychange', visibility) }
  }, [])
  useEffect(() => { void loadWorkspace() }, [])
  useEffect(startGameRuntime, [])
  useEffect(() => { document.documentElement.lang = config.language }, [config.language])
  useEffect(() => {
    if (!native) return
    let active = true
    let unlisten: (() => void) | undefined
    void desktop().onCloseRequested(event => { event.preventDefault(); void stop() })
      .then(off => { if (active) unlisten = off; else off() })
    return () => { active = false; unlisten?.() }
  }, [native])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => useLab.setState({ notice: null }), 3400)
    return () => clearTimeout(timer)
  }, [notice])
  function nav(items: typeof mainNavigation) {
    return items.map(([id, ru, english, Icon]) => <button className={'nav-item ' + (route === id ? 'active' : '')}
      key={id} title={tr(ru, english)} aria-label={tr(ru, english)} aria-current={route === id ? 'page' : undefined}
      onClick={() => id === 'aiCoach' ? openCoachPage() : go(id)}><Icon size={18} strokeWidth={1.7} /><span>{tr(ru, english)}</span>{route === id && <ChevronRight size={14} className="nav-arrow" />}</button>)
  }
  const pages = {
    home: <Dashboard openSetup={openSetup} />, game: <GamePage openSetup={openSetup} focus={focus} concentrate={() => void concentrate()} />, analysis: <AnalysisPage playFrom={openSetup} />,
    openings: <OpeningsPage playFrom={openSetup} />, tactics: <TacticsPage playFrom={openSetup} />, endgames: <EndgamesPage playFrom={openSetup} />,
    editor: <EditorPage playFrom={openSetup} />, coach: <CoachPage />, history: <HistoryPage />, stats: <StatsPage />, settings: <SettingsPage />,
    import: <ImportPage playFrom={openSetup} />, compare: <ComparePage playFrom={openSetup} />, aiCoach: <AiCoachPage />,
    engines: <Suspense fallback={<div className="skeleton" role="status" aria-label="Загружаем библиотеку движков" />}><EngineHub /></Suspense>,
    opponents: <Suspense fallback={<div className="skeleton" role="status" aria-label="Загружаем лабораторию" />}><OpponentLab /></Suspense>,
    training: <Suspense fallback={<div className="skeleton" role="status" aria-label="Загружаем центр обучения" />}><TrainingCenter playFrom={openSetup} /></Suspense>,
    review: <Suspense fallback={<div className="skeleton" role="status" aria-label="Загружаем разбор партии" />}><GameReviewPage playFrom={openSetup} /></Suspense>,
  }
  return <div className={'app theme-' + theme + ' backdrop-' + (look.backdrop ?? 'gradient') + (config.pinnedPanels ? '' : ' panels-unpinned') + (config.sidebar ? '' : ' rail') + (look.compact ? ' compact' : '') + (focus ? ' concentration' : '') + (!duration ? ' reduced' : '')}
    style={{
      '--accent': theme === 'Ivory' && config.accent === '#b6f75a' ? '#4c7116' : config.accent, '--panel': config.panel + 'px',
      '--glow': look.glow / 100, '--ambient': look.ambient / 100, '--opacity': look.opacity + '%', '--blur': look.blur + 'px',
      '--motion': duration, '--zoom': look.scale / 100, '--board-scale': config.boardScale / 100, '--custom-bg': look.background, '--custom-surface': look.surface,
      '--wallpaper': 'url("' + (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(look.wallpaper ?? '') ? look.wallpaper : '') + '")',
      fontSize: (14 * look.scale / 100) + 'px',
    } as CSSProperties}>
    <header className="titlebar" data-tauri-drag-region onDoubleClick={maximize}>
      <div className="title-app" data-tauri-drag-region><img src="/brand/mark.svg" alt="" data-tauri-drag-region /><span data-tauri-drag-region>CHESS LAB</span></div>
      <div className="titlebar-controls" onDoubleClick={event => event.stopPropagation()}>
        <IconButton title={tr('Полноэкранный режим', 'Fullscreen')} action={full}><Maximize size={13} /></IconButton>
        {native && <><IconButton title={tr('Свернуть', 'Minimize')} action={minimize}><Minus size={15} /></IconButton>
          <IconButton title={tr('Размер окна', 'Maximize')} action={maximize}><Square size={12} /></IconButton>
          <IconButton className="window-close" title={tr('Закрыть приложение', 'Close app')} action={() => void stop()}><X size={15} /></IconButton></>}
      </div>
    </header>
    <div className="app-body">
      <aside className="sidebar">
        <div className="branding"><button className="brand-button" onClick={() => go('home')} aria-label="CHESS LAB"><img src="/brand/mark.svg" alt="" />
          <span><b>CHESS<span className="brand-lab"> LAB</span></b></span></button>
          <IconButton className="rail-control" title={tr('Боковое меню', 'Toggle sidebar')} action={() => useLab.getState().patchSettings({ sidebar: !config.sidebar })}>
            {config.sidebar ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}</IconButton></div>
        <nav aria-label={tr('Навигация', 'Navigation')}>
          <div className="nav-label">{tr('РАБОЧАЯ ОБЛАСТЬ', 'WORKSPACE')}</div>{nav(mainNavigation)}
          <div className="nav-label later">{tr('МОЙ ПРОГРЕСС', 'MY PROGRESS')}</div>{nav(progressNavigation)}
        </nav>
        <div className="sidebar-bottom">
          {nav([['settings', 'Настройки', 'Settings', Settings]])}
          <button className="nav-item" onClick={() => setHelp(true)} title={tr('Справка', 'Help')}><CircleHelp size={18} /><span>{tr('Справка', 'Help')}</span></button>
        </div>
      </aside>
      <div className="main-region">
        <div className="app-strip"><span>{tr('Рабочая область', 'Workspace')} <ChevronRight size={13} /> <b>{[...mainNavigation, ...progressNavigation].find(item => item[0] === route)?.[config.language === 'en' ? 2 : 1] ?? tr('Настройки', 'Settings')}</b></span>
          <div className="row"><button className="command-trigger" onClick={() => showCommands(true)}><Search size={14} /><span>{tr('Команды', 'Commands')}</span><kbd>Ctrl K</kbd></button></div></div>
        {ready && !error && <DeskTabs newGame={openSetup} />}
        <motion.main id="main-content" key={route} className={'page-' + route} initial={{ opacity: duration ? .6 : 1 }} animate={{ opacity: 1 }} transition={{ duration: .24 * duration }}>
          {!ready ? <div className="launch-screen"><img src="/brand/mark.svg" alt="" /><strong>CHESS LAB</strong><div className="skeleton" role="status" aria-label={tr('Загрузка…', 'Loading…')} /></div> : error
            ? <div className="empty stack"><p className="error">{error}</p><button className="secondary" onClick={() => void loadWorkspace()}>{tr('Повторить', 'Retry')}</button></div>
            : pages[route]}
        </motion.main>
      </div>
    </div>
    {setup !== false && <GameSetup initialFen={setup} close={() => setSetup(false)} />}
    {opponent && <GameSetup initialPanel={opponent.panel} editing={opponent.branch ? undefined : opponent.game}
      branch={opponent.branch ? opponent.game : undefined} close={() => setOpponent(undefined)} />}
    <AiCoachDrawer />
    {commands && <Commands close={() => showCommands(false)} commands={[
      { label: 'Новая партия', run: () => openSetup(), icon: Plus, section: 'Действие' },
      { label: 'Импорт FEN / PGN', run: () => go('import'), icon: Upload, section: 'Действие' },
      { label: 'Полноэкранный режим', run: full, icon: Maximize, section: 'Окно' },
      { label: 'Открыть менеджер движков', run: () => go('engines'), icon: Cpu, section: 'Действие' },
      { label: 'Остановить вычисления', run: () => { pauseTournaments(); cancelCalibration(); stopCalculations() }, icon: Power, section: 'Действие' },
      { label: 'Создать соперника по партиям', run: () => { useLab.setState({ opponentPane: 'imitation' }); go('opponents') }, icon: FlaskConical, section: 'Действие' },
      ...([['Спросить ИИ-тренера',''],['Объяснить текущую позицию','Объясни текущую позицию'],
        ['Объяснить последний ход','Объясни последний ход'],['Найти угрозы','Какие здесь угрозы?'],
        ['Сравнить ходы','Сравни доступные продолжения'],['Разобрать партию','Разбери партию: итог и ключевые моменты'],
        ['Объяснить дебют','Объясни идеи выбранного дебюта'],['Найти мои слабые стороны','Какие ошибки я повторяю?']] as const).map(([label,prompt]) =>
        ({ label, run: () => openCoach(currentCoachContext(), prompt, route), icon: BrainCircuit, section: 'ИИ-тренер' })),
      { label: 'Остановить генерацию', run: stopCoach, icon: Power, section: 'ИИ-тренер' },
      { label: 'Сменить языковую модель', run: () => { useLab.setState({ enginePane: 'llm' }); go('engines') }, icon: Cpu, section: 'ИИ-тренер' },
      { label: 'Выгрузить модель', run: () => { useLab.setState({ enginePane: 'llm', unloadModelPrompt: true }); go('engines') }, icon: Cpu, section: 'ИИ-тренер' },
      ...(activeGame && !activeGame.outcome ? [
        { label: 'Сменить движок', run: () => changeOpponent('engine'), icon: Cpu, section: 'Партия' },
        { label: 'Настроить соперника', run: () => changeOpponent('engine'), icon: Settings, section: 'Партия' },
        { label: 'Выбрать дебют', run: () => changeOpponent('book'), icon: BookOpen, section: 'Партия' },
        { label: 'Изменить уровень', run: () => changeOpponent('engine'), icon: Activity, section: 'Партия' },
        { label: 'Создать ветку с другим движком', run: () => changeOpponent('engine', true), icon: GitBranch, section: 'Партия' },
      ] : []),
      ...[...mainNavigation, ...progressNavigation].map(([id, ru, english, icon]) => ({ label: tr(ru, english), icon, run: () => go(id), section: 'Раздел' })),
      ...recent.flatMap(id => {
        const entry = [...mainNavigation, ...progressNavigation].find(row => row[0] === id)
        return entry ? [{ label: 'Недавно · ' + tr(entry[1], entry[2]), icon: entry[3], run: () => go(id), section: 'История переходов' }] : []
      }),
      { label: 'Настройки', run: () => go('settings'), icon: Settings, section: 'Раздел' },
      { label: 'Справка', run: () => setHelp(true), icon: CircleHelp, section: 'Раздел' },
    ]} />}
    {help && <Dialog title={tr('О CHESS LAB', 'About CHESS LAB')} close={() => setHelp(false)}><div className="modal-body stack">
      <div className="help-brand"><img src="/brand/mark.svg" alt="" /><div><strong>CHESS LAB 1.4.0-dev</strong><p className="muted">{tr('Шахматная студия', 'Chess studio')}</p></div></div>
      <div className="tag">{activeEngineCount}/2 {tr('движка доступны', 'engines available')}</div>
      <button className="secondary" onClick={() => { setHelp(false); go('import') }}>{tr('Импорт FEN / PGN', 'Import FEN / PGN')}</button>
      <div className="help-keys"><kbd>Ctrl K</kbd> Команды <kbd>F11</kbd> Экран <kbd>F</kbd> Перевернуть доску</div>
      <p className="small muted">Stockfish · Maia Chess · Lichess</p>
    </div></Dialog>}
    <AnimatePresence>{notice && <motion.div className={'toast ' + notice.type} role="status" key={notice.key} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 16 }} transition={{ duration: .16 * duration }}>
      {notice.message}<IconButton title="Закрыть уведомление" action={() => useLab.setState({ notice: null })}><X size={15} /></IconButton></motion.div>}</AnimatePresence>
  </div>
}

createRoot(document.getElementById('root')!).render(<App />)

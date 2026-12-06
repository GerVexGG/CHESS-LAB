import '@fontsource-variable/manrope'
import '@fontsource/ibm-plex-mono/400.css'
import './ui/style.css'
import './ui/studio.css'
import { createRoot } from 'react-dom/client'
import { useEffect, useState, type CSSProperties } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { useShallow } from 'zustand/react/shallow'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  Activity, BarChart3, BookOpen, BrainCircuit, ChevronLeft, ChevronRight, CircleHelp, Crosshair,
  Flag, FolderClock, LayoutGrid, Maximize, Minus, PanelLeftClose, PanelLeftOpen, Plus, Search, Settings, Square, Upload,
  Swords, Wrench, X, type LucideIcon,
} from 'lucide-react'
import { flush, loadWorkspace, useLab } from './core/store'
import { pause } from './core/game'
import { stopEngine } from './core/engine'
import type { Route } from './core/types'
import { Dialog, en, IconButton, useHotkey } from './ui/common'
import { Dashboard } from './features/Dashboard'
import { GamePage, GameSetup, ImportGame } from './features/GamePage'
import { AnalysisPage } from './features/AnalysisPage'
import { OpeningsPage } from './features/OpeningsPage'
import { EndgamesPage, TacticsPage } from './features/Training'
import { EditorPage } from './features/EditorPage'
import { SettingsPage } from './features/SettingsPage'
import { CoachPage, HistoryPage, StatsPage } from './features/Records'
import { Commands } from './ui/Commands'

const mainNavigation: [Route, string, string, LucideIcon][] = [
  ['home', 'Обзор', 'Overview', LayoutGrid], ['game', 'Играть', 'Play', Swords], ['analysis', 'Анализ', 'Analysis', Activity],
  ['openings', 'Дебюты', 'Openings', BookOpen], ['tactics', 'Тактика', 'Tactics', Crosshair],
  ['endgames', 'Эндшпили', 'Endgames', Flag], ['editor', 'Редактор', 'Editor', Wrench],
]
const progressNavigation: [Route, string, string, LucideIcon][] = [
  ['coach', 'Тренер', 'Coach', BrainCircuit], ['history', 'История', 'History', FolderClock],
  ['stats', 'Статистика', 'Statistics', BarChart3],
]

function App() {
  const { settings, route, go, notice, ready, error, engines } = useLab(useShallow(s => ({
    settings: s.settings, route: s.route, go: s.go, notice: s.notice, ready: s.ready, error: s.error, engines: s.engines,
  })))
  const config = settings[0]
  const native = isTauri()
  const [setup, setSetup] = useState<string | false>(false)
  const [help, setHelp] = useState(false)
  const [importing, setImporting] = useState(false)
  const [commands, showCommands] = useState(false)
  const [focus, setFocus] = useState(false)
  const [hidden, setHidden] = useState(document.hidden)
  const reduced = useReducedMotion()
  const look = config.look
  const duration = reduced || hidden ? 0 : look.motion / 100
  const theme = config.theme === 'dark' ? 'Midnight' : config.theme === 'graphite' ? 'Obsidian' : config.theme
  const tr = (ru: string, english: string) => en(config.language, ru, english)
  const openSetup = (fen?: string) => setSetup(typeof fen === 'string' ? fen : '')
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
    const state = useLab.getState()
    const game = state.games.find(game => game.id === state.active)
    if (game && game.anchor !== null) state.updateGame(pause(game))
    try { await flush() } catch { return }
    for (const channel of ['game', 'analysis', 'coach'] as const) stopEngine(channel)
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
      onClick={() => go(id)}><Icon size={18} strokeWidth={1.7} /><span>{tr(ru, english)}</span>{route === id && <ChevronRight size={14} className="nav-arrow" />}</button>)
  }
  const pages = {
    home: <Dashboard openSetup={openSetup} />, game: <GamePage openSetup={openSetup} focus={focus} concentrate={() => void concentrate()} />, analysis: <AnalysisPage playFrom={openSetup} />,
    openings: <OpeningsPage playFrom={openSetup} />, tactics: <TacticsPage />, endgames: <EndgamesPage />,
    editor: <EditorPage playFrom={openSetup} />, coach: <CoachPage />, history: <HistoryPage />, stats: <StatsPage />, settings: <SettingsPage />,
  }
  return <div className={'app theme-' + theme + (config.sidebar ? '' : ' rail') + (look.compact ? ' compact' : '') + (focus ? ' concentration' : '') + (!duration ? ' reduced' : '')}
    style={{
      '--accent': theme === 'Ivory' && config.accent === '#b6f75a' ? '#4c7116' : config.accent, '--panel': config.panel + 'px',
      '--glow': look.glow / 100, '--ambient': look.ambient / 100, '--opacity': look.opacity + '%', '--blur': look.blur + 'px',
      '--motion': duration, '--zoom': look.scale / 100, '--board-scale': config.boardScale / 100, '--custom-bg': look.background, '--custom-surface': look.surface,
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
          <button className="profile" onClick={() => go('settings')} title={config.name || 'Игрок'}>
            <span className="avatar">{config.avatar ? <img src={config.avatar} alt="" /> : (config.name.trim()[0] || 'И').toUpperCase()}</span>
            <span className="profile-name"><strong>{config.name || 'Игрок'}</strong><small>{tr('Локальный профиль', 'Local profile')}</small></span><ChevronLeft size={14} /></button>
        </div>
      </aside>
      <div className="main-region">
        <div className="app-strip"><span>{tr('Рабочая область', 'Workspace')} <ChevronRight size={13} /> <b>{[...mainNavigation, ...progressNavigation].find(item => item[0] === route)?.[config.language === 'en' ? 2 : 1] ?? tr('Настройки', 'Settings')}</b></span>
          <div className="row"><button className="command-trigger" onClick={() => showCommands(true)}><Search size={14} /><span>{tr('Команды', 'Commands')}</span><kbd>Ctrl K</kbd></button><span className="app-status"><i className={activeEngineCount ? '' : 'idle'} /> {tr('Локальный режим', 'Local mode')}</span></div></div>
        <motion.main id="main-content" key={route} className={'page-' + route} initial={{ opacity: duration ? .6 : 1 }} animate={{ opacity: 1 }} transition={{ duration: .24 * duration }}>
          {!ready ? <div className="launch-screen"><img src="/brand/mark.svg" alt="" /><strong>CHESS LAB</strong><div className="skeleton" role="status" aria-label={tr('Загрузка…', 'Loading…')} /></div> : error
            ? <div className="empty stack"><p className="error">{error}</p><button className="secondary" onClick={() => void loadWorkspace()}>{tr('Повторить', 'Retry')}</button></div>
            : pages[route]}
        </motion.main>
      </div>
    </div>
    {setup !== false && <GameSetup initialFen={setup} close={() => setSetup(false)} />}
    {commands && <Commands close={() => showCommands(false)} commands={[
      { label: 'Новая партия', run: () => openSetup(), icon: Plus, section: 'Действие' },
      { label: 'Импорт FEN / PGN', run: () => setImporting(true), icon: Upload, section: 'Действие' },
      { label: 'Полноэкранный режим', run: full, icon: Maximize, section: 'Окно' },
      ...[...mainNavigation, ...progressNavigation].map(([id, ru, english, icon]) => ({ label: tr(ru, english), icon, run: () => go(id), section: 'Раздел' })),
      { label: 'Настройки', run: () => go('settings'), icon: Settings, section: 'Раздел' },
      { label: 'Справка', run: () => setHelp(true), icon: CircleHelp, section: 'Раздел' },
    ]} />}
    {importing && <ImportGame close={() => setImporting(false)} openSetup={openSetup} />}
    {help && <Dialog title={tr('О CHESS LAB', 'About CHESS LAB')} close={() => setHelp(false)}><div className="modal-body stack">
      <div className="help-brand"><img src="/brand/mark.svg" alt="" /><div><strong>CHESS LAB 1.1</strong><p className="muted">{tr('Локальная шахматная студия', 'Local chess studio')}</p></div></div>
      <div className="tag">{activeEngineCount}/2 {tr('движка доступны', 'engines available')}</div>
      <button className="secondary" onClick={() => { setHelp(false); setImporting(true) }}>{tr('Импорт FEN / PGN', 'Import FEN / PGN')}</button>
      <div className="help-keys"><kbd>Ctrl K</kbd> Команды <kbd>F11</kbd> Экран <kbd>F</kbd> Перевернуть доску</div>
      <p className="small muted">Stockfish · Maia Chess · Lichess</p>
    </div></Dialog>}
    <AnimatePresence>{notice && <motion.div className={'toast ' + notice.type} role="status" key={notice.key} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 16 }} transition={{ duration: .16 * duration }}>
      {notice.message}<IconButton title="Закрыть уведомление" action={() => useLab.setState({ notice: null })}><X size={15} /></IconButton></motion.div>}</AnimatePresence>
  </div>
}

createRoot(document.getElementById('root')!).render(<App />)

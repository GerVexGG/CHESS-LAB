import '@fontsource-variable/manrope'
import '@fontsource/ibm-plex-mono/400.css'
import './ui/style.css'
import { createRoot } from 'react-dom/client'
import { useEffect, useState, type CSSProperties } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  Activity, BarChart3, BookOpen, BrainCircuit, ChevronLeft, ChevronRight, CircleHelp, Crosshair,
  Flag, FolderClock, LayoutGrid, Maximize, Minus, PanelLeftClose, PanelLeftOpen, Settings, Square,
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
  const { settings, route, go, notice, ready, error, engines } = useLab()
  const config = settings[0]
  const native = isTauri()
  const [setup, setSetup] = useState<string | false>(false)
  const [help, setHelp] = useState(false)
  const [importing, setImporting] = useState(false)
  const tr = (ru: string, english: string) => en(config.language, ru, english)
  const openSetup = (fen?: string) => setSetup(typeof fen === 'string' ? fen : '')
  const activeEngineCount = engines.filter(Boolean).length
  const desktop = () => getCurrentWindow()
  const full = () => {
    if (native) void desktop().isFullscreen().then(value => desktop().setFullscreen(!value))
    else if (document.fullscreenElement) void document.exitFullscreen()
    else void document.documentElement.requestFullscreen()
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
    home: <Dashboard openSetup={openSetup} />, game: <GamePage openSetup={openSetup} />, analysis: <AnalysisPage playFrom={openSetup} />,
    openings: <OpeningsPage playFrom={openSetup} />, tactics: <TacticsPage />, endgames: <EndgamesPage />,
    editor: <EditorPage playFrom={openSetup} />, coach: <CoachPage />, history: <HistoryPage />, stats: <StatsPage />, settings: <SettingsPage />,
  }
  return <div className={'app theme-' + config.theme + (config.sidebar ? '' : ' rail')} style={{ '--accent': config.accent, '--panel': config.panel + 'px' } as CSSProperties}>
    <header className="titlebar" data-tauri-drag-region onDoubleClick={maximize}>
      <div className="title-app" data-tauri-drag-region><img src="/mark.png" alt="" data-tauri-drag-region /><span data-tauri-drag-region>CHESS LAB</span></div>
      <div className="titlebar-controls" onDoubleClick={event => event.stopPropagation()}>
        <IconButton title={tr('Полноэкранный режим', 'Fullscreen')} action={full}><Maximize size={13} /></IconButton>
        {native && <><IconButton title={tr('Свернуть', 'Minimize')} action={minimize}><Minus size={15} /></IconButton>
          <IconButton title={tr('Размер окна', 'Maximize')} action={maximize}><Square size={12} /></IconButton>
          <IconButton className="window-close" title={tr('Закрыть приложение', 'Close app')} action={() => void stop()}><X size={15} /></IconButton></>}
      </div>
    </header>
    <div className="app-body">
      <aside className="sidebar">
        <div className="branding"><button className="brand-button" onClick={() => go('home')} aria-label="CHESS LAB"><img src="/mark.png" alt="" />
          <span><b>CHESS<span className="brand-lab"> LAB</span></b><small>{tr('ШАХМАТНАЯ СТУДИЯ', 'CHESS STUDIO')}</small></span></button>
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
          <div className="row"><span className="app-status"><i className={activeEngineCount ? '' : 'idle'} /> {tr('Локальный режим', 'Local mode')}</span><span className="version mono">V1.0</span></div></div>
        <main id="main-content" key={route}>
          {!ready ? <div className="empty">{tr('Загрузка…', 'Loading…')}</div> : error
            ? <div className="empty stack"><p className="error">{error}</p><button className="secondary" onClick={() => void loadWorkspace()}>{tr('Повторить', 'Retry')}</button></div>
            : pages[route]}
        </main>
      </div>
    </div>
    {setup !== false && <GameSetup initialFen={setup} close={() => setSetup(false)} />}
    {importing && <ImportGame close={() => setImporting(false)} openSetup={openSetup} />}
    {help && <Dialog title={tr('О CHESS LAB', 'About CHESS LAB')} close={() => setHelp(false)}><div className="modal-body stack">
      <p>{tr('CHESS LAB 1.0 — локальная шахматная студия. История игр, тренировки и настройки хранятся на этом компьютере.',
        'CHESS LAB 1.0 is a local chess studio. Your history, training and settings are stored on this computer.')}</p>
      <div className="tag">{activeEngineCount}/2 {tr('движка доступны', 'engines available')}</div>
      <button className="secondary" onClick={() => { setHelp(false); setImporting(true) }}>{tr('Импорт FEN / PGN', 'Import FEN / PGN')}</button>
      <p className="small muted">Stockfish GPL-3.0 · LCZero GPL-3.0 · Lichess CC0 · Cburnett CC BY-SA 3.0</p>
    </div></Dialog>}
    <AnimatePresence>{notice && <motion.div className={'toast ' + notice.type} role="status" key={notice.key} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 16 }}>
      {notice.message}<IconButton title="Закрыть уведомление" action={() => useLab.setState({ notice: null })}><X size={15} /></IconButton></motion.div>}</AnimatePresence>
  </div>
}

createRoot(document.getElementById('root')!).render(<App />)

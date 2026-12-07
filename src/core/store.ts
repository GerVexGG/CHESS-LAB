import { create } from 'zustand'
import type { CoachChat } from './coach-types'
import type { Calibration, OpponentProfile, Tournament, TournamentGame } from './opponent-types'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { defaultConfig, pause } from './game'
import { lookDefaults } from '../ui/appearance'
import { repairAppearance } from './themes'
import { START } from './chess'
import { addTab, closeTab, emptyDesk, forkGame } from './workbench'
import type { AnalysisDocument, Attempt, BookVisit, CustomTheme, Desk, DeskTab, EndgameResult, EngineEntry, EngineFailure, Game, Guide, MoveReview, Opening, OpeningProgress, OpponentPreset, Position, Review, Route, Settings } from './types'
import type { CustomPersonality } from './personalities'
import engineBaseline from './engine-baseline.json'
import personalityBaseline from './personality-baseline.json'
import type { Exercise, PuzzleSet, ReviewCard, StudyPlan } from '../training/types'

export const guideDefaults: Guide = {
  enabled: false, best: true, candidates: true, arrows: true, attacked: false, undefended: false,
  blunder: false, material: false, evaluation: true, threats: false, explanation: true, preview: false, variations: true,
}

export const defaults: Settings = {
  id: 'default', name: 'Игрок', avatar: '', accent: '#b6f75a', theme: 'Midnight', light: '#d6d9dc', dark: '#637b8b',
  boardScale: 100, panel: 332, notation: true, last: true, legal: true, sounds: true, volume: 35,
  animation: 160, drag: true, sidebar: true, language: 'ru', syzygy: '', guide: guideDefaults,
  keys: { fullscreen: 'F11', flip: 'f', pause: ' ' }, game: defaultConfig, pieces: 'classic', showPanel: true,
  customBoard: '', customPieces: '',
  look: lookDefaults,
  backgroundGames: false, concealThemes: false, pinnedPanels: true,
  limits: { threads: 10, memory: 768, parallel: 3, idleSeconds: 90 },
  llm: { url: 'http://127.0.0.1:11434', model: 'qwen3:8b', quickModel: '', deepModel: '', timeout: 45000, keepAlive: 0,
    context: 4096, tokens: 450, temperature: .25, thinking: false, showThinking: false, toolCalling: false, priority: 'balanced',
    provider: 'smart', hybridAutomation: true },
}

interface Collections {
  games: Game; settings: Settings; attempts: Attempt; openings: OpeningProgress; customOpenings: Opening; positions: Position; reviews: Review; endgames: EndgameResult; desks: Desk
  engineEntries: EngineEntry; opponentPresets: OpponentPreset; bookVisits: BookVisit
  coachChats: CoachChat
  opponents: OpponentProfile; calibrations: Calibration; tournaments: Tournament; tournamentGames: TournamentGame
  engineFailures: EngineFailure; personalities: CustomPersonality
  exercises: Exercise; srs: ReviewCard; studyPlans: StudyPlan; puzzleSets: PuzzleSet
  themes: CustomTheme
}
type Collection = keyof Collections
type Records = { [K in Collection]: Collections[K][] }
const empty: Records = { games: [], settings: [defaults], attempts: [], openings: [], customOpenings: [], positions: [], reviews: [], endgames: [], desks: [emptyDesk],
  engineEntries: [], opponentPresets: [], bookVisits: [], coachChats: [], opponents: [], calibrations: [], tournaments: [], tournamentGames: [],
  engineFailures: [], personalities: [],
  exercises: [], srs: [], studyPlans: [], puzzleSets: [], themes: [] }
const browserKey = 'chess-lab-workspace'
let writes: Promise<unknown> = Promise.resolve()

function queue(action: () => Promise<unknown>) {
  const next = writes.catch(() => undefined).then(action)
  writes = next
  void next.catch(error => useLab.getState().notify('Ошибка сохранения: ' + String(error), 'error'))
  return next
}

export function flush() { return writes }

type Workspace = Records & {
  route: Route; active: string | null; analysis: AnalysisDocument | null; comparison: [string, string] | null;
  editorFen: string; puzzleId?: string; puzzleTheme?: string; ready: boolean; engines: [boolean, boolean]; error: string;
  engineInventory: EngineEntry[];
  enginePane?: string; unloadModelPrompt?: boolean;
  opponentPane?: string;
  gameEngineStages?: Record<string, string>;
  engineFingerprints?: Record<string,string>;
  coachExercise?: MoveReview;
  reviewTarget: string | null;
  notice: { message: string; type: 'ok' | 'error'; key: number } | null;
  go: (route: Route) => void; notify: (message: string, type?: 'ok' | 'error') => void;
  put: <K extends Collection>(collection: K, item: Collections[K], snapshot?: Collections[K]) => void;
  remove: (collection: Collection, id: string) => void;
  patchSettings: (patch: Partial<Settings>) => void;
  runGame: (game: Game) => void; updateGame: (game: Game) => void;
  focusTab: (id: string) => void; addAnalysis: (document: AnalysisDocument, title?: string) => void;
  removeTab: (id: string) => void; reopenTab: () => void; renameTab: (id: string, title: string) => void;
  duplicateTab: (id: string) => void; patchAnalysis: (id: string, patch: Partial<AnalysisDocument>) => void;
  openReview: (gameId: string) => void;
}

const writeBrowser = () => {
  const state = useLab.getState()
  const entries = Object.keys(empty).map(key => {
    const collection = key as Collection
    return [collection, collection === 'games' ? state.games.map(game => game.anchor !== null ? pause(game) : game) : state[collection]]
  })
  localStorage.setItem(browserKey, JSON.stringify(Object.fromEntries(entries)))
}

export const useLab = create<Workspace>((set, get) => ({
  ...empty, route: 'home', active: null, analysis: null, comparison: null, editorFen: '', ready: false, engines: [false, false], engineInventory: [], error: '', reviewTarget: null, notice: null,
  go: route => {
    const state = get()
    if (route === 'analysis' || route === 'game') {
      const desk = state.desks[0]
      const current = desk.tabs.find(tab => tab.id === desk.selected && tab.kind === route) ??
        desk.tabs.findLast(tab => tab.kind === route && (tab.kind === 'analysis' || state.games.some(game => game.id === tab.gameId)))
      if (current) { state.focusTab(current.id); return }
      if (route === 'analysis') { state.addAnalysis({ fen: START, moves: [] }); return }
      const game = state.games.find(row => row.id === state.active)
      if (game) { state.runGame(game); return }
    }
    leaveGame(state)
    set({ route })
    const desk = get().desks[0]
    if (desk.recent[0] !== route) state.put('desks', { ...desk, recent: [route, ...desk.recent.filter(row => row !== route)].slice(0, 8) })
  },
  notify: (message, type = 'ok') => set({ notice: { message, type, key: Date.now() } }),
  put: (collection, item, snapshot = item) => {
    set(state => ({ [collection]: [item, ...state[collection].filter(existing => existing.id !== item.id)] }))
    void queue(() => isTauri()
      ? invoke('write_record', { collection, id: item.id, record: snapshot })
      : Promise.resolve(writeBrowser()))
  },
  remove: (collection, id) => {
    set(state => ({ [collection]: state[collection].filter(item => item.id !== id) }))
    void queue(() => isTauri() ? invoke('delete_record', { collection, id }) : Promise.resolve(writeBrowser()))
  },
  patchSettings: patch => get().put('settings', { ...get().settings[0], ...patch }),
  runGame: game => {
    const state = get()
    const desk = state.desks[0]
    if (state.games.find(row => row.id === game.id) !== game) state.updateGame({ ...game, guide: game.guide ?? state.settings[0].guide })
    const existing = desk.tabs.find(tab => tab.kind === 'game' && tab.gameId === game.id)
    if (existing) { state.focusTab(existing.id); return }
    state.put('desks', addTab(desk, { id: game.id, kind: 'game', gameId: game.id,
      title: game.title ?? (game.mode === 'manual' ? 'Ручная партия' : 'Партия · ' +
        (game.config.opponent?.concealed ? 'Скрытый соперник' : game.config.opponent?.name ?? game.config.engineName ??
          getEngine(game.config.engine, state)?.name ?? game.config.engine)) }))
    state.focusTab(game.id)
  },
  focusTab: id => {
    const state = get()
    const desk = state.desks[0]
    const tab = desk.tabs.find(row => row.id === id)
    if (!tab || tab.kind === 'game' && !state.games.some(game => game.id === tab.gameId)) return
    if (tab.kind !== 'game' || tab.gameId !== state.active) leaveGame(state)
    if (desk.selected !== id || desk.recent[0] !== tab.kind) state.put('desks', {
      ...desk, selected: id, recent: [tab.kind, ...desk.recent.filter(route => route !== tab.kind)].slice(0, 8),
    })
    set(tab.kind === 'game' ? { active: tab.gameId, route: 'game' } : { analysis: tab.document, route: 'analysis' })
  },
  addAnalysis: (document, title) => {
    const state = get()
    const archived = state.games.find(game => game.id === document.gameId)
    const id = crypto.randomUUID()
    state.put('desks', addTab(state.desks[0], { id, kind: 'analysis', title: title ?? archived?.title ?? 'Анализ',
      document: { ...document, branches: document.branches ?? archived?.pgn?.branches,
        annotations: document.annotations ?? archived?.pgn?.notes } }))
    state.focusTab(id)
  },
  removeTab: id => {
    const state = get()
    const desk = state.desks[0]
    const tab = desk.tabs.find(row => row.id === id)
    if (tab?.kind === 'game') {
      const game = state.games.find(row => row.id === tab.gameId)
      if (game?.anchor != null) state.updateGame(pause(game))
    }
    const next = closeTab(desk, id)
    if (next === desk) return
    state.put('desks', next)
    if (desk.selected === id && (state.route === 'game' || state.route === 'analysis')) {
      if (next.selected) state.focusTab(next.selected)
      else set({ route: 'home' })
    }
  },
  reopenTab: () => {
    const state = get()
    const tab = state.desks[0].closed.find(row => row.kind === 'analysis' || state.games.some(game => game.id === row.gameId))
    if (!tab) return
    state.put('desks', addTab(state.desks[0], tab))
    state.focusTab(tab.id)
  },
  renameTab: (id, title) => {
    const state = get()
    const desk = state.desks[0]
    const tab = desk.tabs.find(row => row.id === id)
    const name = title.trim().slice(0, 80)
    if (!tab || !name || tab.title === name) return
    state.put('desks', { ...desk, tabs: desk.tabs.map(row => row.id === id ? { ...row, title: name } : row) })
    if (tab.kind === 'game') {
      const game = state.games.find(row => row.id === tab.gameId)
      if (game) state.updateGame({ ...game, title: name })
    }
  },
  duplicateTab: id => {
    const state = get()
    const tab = state.desks[0].tabs.find(row => row.id === id)
    if (!tab) return
    const title = tab.title + ' · копия'
    const game = tab.kind === 'game' ? state.games.find(row => row.id === tab.gameId) : undefined
    if (game) state.runGame(forkGame(game, game.plies.length, title, state.settings[0].guide))
    if (tab.kind === 'analysis') state.addAnalysis(tab.document, title)
  },
  patchAnalysis: (id, patch) => {
    const state = get()
    const desk = state.desks[0]
    const tab = desk.tabs.find(row => row.id === id)
    if (tab?.kind !== 'analysis') return
    const document = { ...tab.document, ...patch }
    if (!Object.keys(patch).some(key => patch[key as keyof AnalysisDocument] !== tab.document[key as keyof AnalysisDocument])) return
    state.put('desks', { ...desk, tabs: desk.tabs.map(row => row.id === id ? { ...tab, document } : row) })
    if (desk.selected === id) set({ analysis: document })
  },
  openReview: gameId => {
    leaveGame(get())
    set({ reviewTarget: gameId, route: 'review' })
  },
  updateGame: game => {
    const previous = get().games.find(record => record.id === game.id)
    if (previous && previous.plies !== game.plies && get().reviews.some(review => review.id === game.id)) {
      get().remove('reviews', game.id)
    }
    get().put('games', game, game.anchor === null ? game : { ...pause(game), updated: game.updated })
  },
}))

function leaveGame(state: Workspace) {
  if (state.route !== 'game' || state.settings[0].backgroundGames) return
  const game = state.games.find(row => row.id === state.active)
  if (game?.anchor != null) state.updateGame(pause(game))
}

export async function loadWorkspace() {
  try {
    const records = isTauri()
      ? await invoke<Partial<Records>>('read_workspace')
      : JSON.parse(localStorage.getItem(browserKey) ?? '{}') as Partial<Records>
    const saved = records.settings?.[0]
    useLab.setState({ ...empty, ...records, settings: [{
      ...defaults, ...saved, guide: { ...guideDefaults, ...saved?.guide },
      game: { ...defaultConfig, ...saved?.game, style: { ...defaultConfig.style, ...saved?.game?.style } },
      keys: { ...defaults.keys, ...saved?.keys }, look: { ...lookDefaults, ...saved?.look },
      limits: { ...defaults.limits, ...saved?.limits }, llm: { ...defaults.llm, ...saved?.llm, model: saved?.llm?.model || defaults.llm.model },
    }] })
    const state = useLab.getState()
    const repair = repairAppearance(state.settings[0], state.themes)
    if (Object.keys(repair).length) useLab.getState().patchSettings(repair)
    const desk = state.desks[0]
    const exists = (tab: DeskTab) => tab.kind === 'analysis' || state.games.some(game => game.id === tab.gameId)
    const tabs = desk.tabs.filter(exists)
    const selected = tabs.find(tab => tab.id === desk.selected) ?? tabs.at(-1)
    const latest = state.games.filter(g => !g.imported && !g.outcome).sort((a, b) => b.updated - a.updated)[0]
    useLab.setState({ desks: [{ ...desk, tabs, selected: selected?.id ?? null, closed: desk.closed.filter(exists) }],
      active: selected?.kind === 'game' ? selected.gameId : latest?.id ?? null,
      analysis: selected?.kind === 'analysis' ? selected.document : null })
    if (isTauri()) {
      const [engines, engineInventory] = await Promise.all([invoke<[boolean, boolean]>('engine_status'), invoke<EngineEntry[]>('engine_inventory')])
      useLab.setState({ engines, engineInventory })
      const entries = getEngineEntries().filter(row => !row.disabled && (row.id in engineBaseline || row.id in personalityBaseline || row.diagnostic?.fingerprint))
      void invoke<Record<string, string>>('engine_fingerprints', { entries }).then(engineFingerprints => {
        useLab.setState({ engineFingerprints })
      }).catch(reason => useLab.getState().notify('Проверка файлов движков: ' + String(reason), 'error'))
    }
    useLab.setState(state => {
      const rounds = new Map(state.tournamentGames.map(row => [row.id, row]))
      return { ready: true, error: '', tournaments: state.tournaments.map(row => ({
        ...row, status: row.status === 'running' ? 'paused' : row.status,
        rounds: row.rounds.map(round => {
          const saved = rounds.get(round.id)
          return saved?.tournamentId === row.id ? { ...round, game: saved.game, elapsedMs: saved.elapsedMs } : round
        }),
      })) }
    })
  } catch (error) {
    useLab.setState({ error: String(error), ready: true })
  }
}

export function getEngineEntries(state = useLab.getState()) {
  const entries = new Map(state.engineInventory.map(row => [row.id, row]))
  for (const row of state.engineEntries) {
    const managed = entries.get(row.id)
    if (row.managed && !managed?.managed) continue
    if (managed?.managed) {
      const release = managed.versions?.find(version => version.version === row.version) ?? managed
      entries.set(row.id, { ...managed, ...row, ...release, versions: managed.versions, options: row.options,
        diagnostic: row.version === release.version ? row.diagnostic : undefined, disabled: row.disabled, removed: row.removed,
        startupMs: row.version === release.version ? row.startupMs ?? release.startupMs : release.startupMs })
    } else entries.set(row.id, { ...managed, ...row })
  }
  return [...entries.values()].filter(row => !row.removed).map(row => {
    const baseline = (engineBaseline as Record<string, EngineEntry['diagnostic']>)[row.id]
    if ((!row.diagnostic || !row.diagnostic.fingerprint && !row.diagnostic.error && !row.diagnostic.invalidated) &&
        baseline?.fingerprint && state.engineFingerprints?.[row.id] === baseline.fingerprint) {
      row = { ...row, diagnostic: baseline }
    }
    if (row.diagnostic?.moves && state.engineFingerprints && row.diagnostic.fingerprint !== state.engineFingerprints[row.id] &&
      (row.diagnostic.fingerprint || row.id in engineBaseline)) {
      row = { ...row, diagnostic: { ...row.diagnostic, moves: undefined, invalidated: row.diagnostic.fingerprint ?
        'Файлы или параметры запуска изменились.' : 'Старая проверка не содержит контрольной суммы.' } }
    }
    const calibration = state.calibrations?.find(result => result.id === 'calibration-' + row.id &&
      result.engineVersion === (row.version ?? row.name) && result.strength)
    const verificationFingerprint = state.engineFingerprints?.[row.id]
    return calibration || verificationFingerprint ? { ...row, calibratedStrength: calibration?.strength ?? row.calibratedStrength, verificationFingerprint } : row
  })
}

export function getEngine(id: string, state = useLab.getState()) {
  return getEngineEntries(state).find(row => row.id === id)
}

export function exportFile(name: string, content: string, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([content], { type: type + ';charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export async function copyText(content: string) {
  await navigator.clipboard.writeText(content)
  useLab.getState().notify('Скопировано')
}

export function analyse(fen: string, moves: string[] = [], at?: number, gameId?: string) {
  useLab.getState().addAnalysis({ fen, moves, at, gameId })
}

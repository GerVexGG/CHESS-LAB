import { create } from 'zustand'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { defaultConfig, pause } from './game'
import { lookDefaults } from '../ui/appearance'
import type { Attempt, EndgameResult, Game, Guide, Opening, OpeningProgress, Position, Review, Route, Settings } from './types'

export const guideDefaults: Guide = {
  enabled: false, best: true, candidates: true, arrows: true, attacked: false, undefended: false,
  blunder: false, material: false, evaluation: true, threats: false, explanation: true, preview: false, variations: true,
}

export const defaults: Settings = {
  id: 'default', name: 'Игрок', avatar: '', accent: '#b6f75a', theme: 'Midnight', light: '#d6d9dc', dark: '#637b8b',
  boardScale: 100, panel: 332, notation: true, last: true, legal: true, sounds: true, volume: 35,
  animation: 160, drag: true, sidebar: true, language: 'ru', syzygy: '', guide: guideDefaults,
  keys: { fullscreen: 'F11', flip: 'f', pause: ' ' }, game: defaultConfig, pieces: 'classic', showPanel: true,
  look: lookDefaults,
}

interface Collections {
  games: Game; settings: Settings; attempts: Attempt; openings: OpeningProgress; customOpenings: Opening; positions: Position; reviews: Review; endgames: EndgameResult
}
type Collection = keyof Collections
type Records = { [K in Collection]: Collections[K][] }
const empty: Records = { games: [], settings: [defaults], attempts: [], openings: [], customOpenings: [], positions: [], reviews: [], endgames: [] }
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
  route: Route; active: string | null; analysis: { fen: string; moves: string[]; gameId?: string; at?: number } | null;
  editorFen: string; puzzleId?: string; puzzleTheme?: string; ready: boolean; engines: [boolean, boolean]; error: string;
  notice: { message: string; type: 'ok' | 'error'; key: number } | null;
  go: (route: Route) => void; notify: (message: string, type?: 'ok' | 'error') => void;
  put: <K extends Collection>(collection: K, item: Collections[K], snapshot?: Collections[K]) => void;
  remove: (collection: Collection, id: string) => void;
  patchSettings: (patch: Partial<Settings>) => void;
  runGame: (game: Game) => void; updateGame: (game: Game) => void;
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
  ...empty, route: 'home', active: null, analysis: null, editorFen: '', ready: false, engines: [false, false], error: '', notice: null,
  go: route => {
    const current = get().games.find(game => game.id === get().active)
    if (get().route === 'game' && route !== 'game' && current?.anchor !== null && current) get().updateGame(pause(current))
    set({ route })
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
    const current = get().games.find(item => item.id === get().active)
    if (current && current.id !== game.id && current.anchor !== null) get().updateGame(pause(current))
    get().updateGame(game)
    set({ active: game.id, route: 'game' })
  },
  updateGame: game => {
    const previous = get().games.find(record => record.id === game.id)
    if (previous && previous.plies !== game.plies && get().reviews.some(review => review.id === game.id)) {
      get().remove('reviews', game.id)
    }
    get().put('games', game, game.anchor === null ? game : { ...pause(game), updated: game.updated })
  },
}))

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
    }] })
    const latest = useLab.getState().games.filter(g => !g.imported && !g.outcome).sort((a, b) => b.updated - a.updated)[0]
    if (latest) useLab.setState({ active: latest.id })
    if (isTauri()) useLab.setState({ engines: await invoke('engine_status') })
    useLab.setState({ ready: true, error: '' })
  } catch (error) {
    useLab.setState({ error: String(error), ready: true })
  }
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
  useLab.getState().go('analysis')
  useLab.setState({ analysis: { fen, moves, at, gameId } })
}

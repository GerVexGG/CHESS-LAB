import { automaticOutcome, replay } from './chess'
import { clockStart, pause } from './game'
import type { Desk, DeskTab, Game, Guide } from './types'
import type { Color } from 'chess.js'

export const emptyDesk: Desk = { id: 'default', tabs: [], closed: [], selected: null, recent: [] }

export function addTab(desk: Desk, tab: DeskTab): Desk {
  return { ...desk, tabs: [...desk.tabs.filter(row => row.id !== tab.id), tab], selected: tab.id,
    closed: desk.closed.filter(row => row.id !== tab.id) }
}

export function closeTab(desk: Desk, id: string): Desk {
  const index = desk.tabs.findIndex(tab => tab.id === id)
  if (index < 0) return desk
  const tab = desk.tabs[index]
  const tabs = desk.tabs.filter(row => row.id !== id)
  return { ...desk, tabs, closed: [tab, ...desk.closed.filter(row => row.id !== id)].slice(0, 20),
    selected: desk.selected === id ? tabs[Math.min(index, tabs.length - 1)]?.id ?? null : desk.selected }
}

export function activeColor(game: Game): Color {
  const first = game.fen.split(' ')[1] === 'b' ? 'b' : 'w'
  return game.plies.length % 2 ? first === 'w' ? 'b' : 'w' : first
}

export function engineOwnsTurn(game: Game) {
  return !game.manualTurn && !game.manualBoth && enginePlaysColor(game, activeColor(game))
}

export function enginePlaysColor(game: Game, side: Color) {
  return game.mode === 'engines' || game.mode !== 'manual' && side !== game.config.player
}

export function engineFor(game: Game, color: Color) {
  return game.mode === 'engines' && color === 'b' ? game.blackConfig?.engine ?? game.config.blackEngine ?? game.config.engine :
    game.config.ultimate && game.mode !== 'engines' ? 'stockfish' : game.config.engine
}

export function forkGame(game: Game, at: number, title: string, guide?: Guide, now = Date.now()): Game {
  const ply = Math.max(0, Math.min(at, game.plies.length))
  const copy = pause(game, now)
  const plies = copy.plies.slice(0, ply)
  const exact = ply === copy.plies.length
  const position = replay(copy.fen, plies.map(step => step.uci))
  return {
    ...copy, id: crypto.randomUUID(), title, parent: { id: game.id, ply }, plies, future: [], viewPly: null,
    clock: exact ? copy.clock : plies.at(-1)?.clock ?? game.training?.startClock ?? clockStart(game.config),
    elapsed: exact ? copy.elapsed : plies.reduce((time, step) => time + step.spent, 0),
    turnElapsed: exact ? copy.turnElapsed : 0,
    created: now, updated: now, outcome: automaticOutcome(position), favorite: false, manualTurn: false, manualBoth: false,
    technicalFailure: undefined, bookState: undefined,
    guide: game.guide ?? guide, imported: false, unrated: true, pgn: undefined,
  }
}

export function archiveFuture(game: Game, now = Date.now()) {
  const plies = [...game.plies, ...game.future]
  const branch = forkGame({ ...game, plies, clock: plies.at(-1)?.clock ?? game.training?.startClock ?? clockStart(game.config),
    elapsed: plies.reduce((total, step) => total + step.spent, 0), anchor: null, turnElapsed: 0 },
    plies.length, 'Прежнее продолжение', game.guide, now)
  return { ...branch, parent: { id: game.id, ply: game.plies.length } }
}

import { Chess, type Color } from 'chess.js'
import { automaticOutcome, canMateOnFlag, opposite, play, replay, START, validatePosition } from './chess'
import type { Clock, Game, GameConfig, MoveSource, Style } from './types'
export { parsePgn } from './pgn'

const neutral: Style = { aggression: 50, exchange: 50, sacrifice: 50, openness: 50, risk: 28, mistakes: 0, speed: 50 }
export const profiles: Record<string, {elo: number; style: Style}> = {
  'Новичок': { elo: 950, style: { ...neutral, mistakes: 42, speed: 80, risk: 65 } },
  'Любитель': { elo: 1400, style: { ...neutral, mistakes: 20, speed: 68 } },
  'Агрессор': { elo: 1700, style: { ...neutral, aggression: 98, sacrifice: 75, openness: 85, risk: 66 } },
  'Тактик': { elo: 1900, style: { ...neutral, aggression: 86, sacrifice: 80, risk: 50 } },
  'Позиционный игрок': { elo: 1850, style: { ...neutral, openness: 12, risk: 18, aggression: 35 } },
  'Защитник': { elo: 1800, style: { ...neutral, exchange: 82, aggression: 20, sacrifice: 12, risk: 16 } },
  'Гамбист': { elo: 1650, style: { ...neutral, sacrifice: 98, aggression: 90, openness: 90, risk: 85 } },
  'Универсальный игрок': { elo: 1600, style: neutral },
  'Стратег': { elo: 2000, style: { ...neutral, openness: 24, risk: 32, speed: 40 } },
  'Хаос': { elo: 1700, style: { ...neutral, aggression: 78, risk: 75, openness: 64, sacrifice: 76 } },
  'Человекоподобный': { elo: 1500, style: { ...neutral, speed: 62, risk: 35 } },
  'Мастер': { elo: 2300, style: { ...neutral, speed: 32, risk: 13 } },
  'Максимальная сила': { elo: 3100, style: neutral },
}
export const defaultConfig: GameConfig = {
  player: 'w', engine: 'stockfish', elo: 1600, depth: 15, think: 850, threads: 2, hash: 64,
  minutes: 10, increment: 5, profile: 'Универсальный игрок', style: neutral, max: false, repertoire: 'any',
}

export function clockStart(config: GameConfig): Clock {
  return { w: config.minutes * 60000, b: config.minutes * 60000 }
}

export function newGame(config: GameConfig, fen: string = START, now = Date.now()): Game {
  const board = validatePosition(fen)
  return {
    id: crypto.randomUUID(), config, fen: board.fen(), clock: clockStart(config), elapsed: 0, plies: [], future: [],
    paused: true, anchor: null, created: now, updated: now, outcome: automaticOutcome(board),
    favorite: false, tags: [], notes: '',
  }
}

export function gameBoard(game: Game) {
  return replay(game.fen, game.plies.map(p => p.uci))
}

export function clockAt(game: Game, side: Color, now: number) {
  return game.config.minutes && game.anchor !== null
    ? { ...game.clock, [side]: Math.max(0, game.clock[side] - Math.max(0, now - game.anchor)) } : game.clock
}

export function pause(game: Game, now = Date.now()): Game {
  if (game.anchor === null) return { ...game, paused: true }
  const board = gameBoard(game)
  const spent = Math.max(0, now - game.anchor)
  return {
    ...game, clock: clockAt(game, board.turn(), now),
    elapsed: game.elapsed + spent, turnElapsed: (game.turnElapsed ?? 0) + spent, anchor: null, paused: true, updated: now,
  }
}

export function flag(game: Game, now: number): Game {
  if (game.outcome || !game.config.minutes || game.anchor === null) return game
  const board = gameBoard(game)
  const side = board.turn()
  if (clockAt(game, side, now)[side] > 0) return game
  const winner = opposite(side)
  return { ...pause(game, now), outcome: canMateOnFlag(board, winner)
    ? { winner, reason: 'Время истекло' } : { reason: 'Время истекло, мат невозможен' } }
}

export function moveGame(game: Game, uci: string, now = Date.now(), source?: MoveSource): Game {
  if (game.outcome || game.paused) return game
  const checked = flag(game, now)
  if (checked.outcome) return checked
  const board = gameBoard(game)
  const side = board.turn()
  const clock = clockAt(game, side, now)
  if (!play(board, uci)) return game
  const spent = game.anchor === null ? 0 : Math.max(0, now - game.anchor)
  const next = game.config.minutes ? { ...clock, [side]: clock[side] + game.config.increment * 1000 } : clock
  const outcome = automaticOutcome(board)
  return { ...game, plies: [...game.plies, { uci, clock: next, spent: (game.turnElapsed ?? 0) + spent, source }], future: [], clock: next, turnElapsed: 0, technicalFailure: undefined, viewPly: null,
    manualTurn: false, unrated: game.unrated || source === 'override' || source === 'expedited' || undefined,
    intervened: game.intervened || source === 'override' || source === 'expedited' || undefined,
    updated: now, elapsed: game.elapsed + spent, anchor: outcome ? null : now, paused: Boolean(outcome), outcome }
}

export function stepGame(game: Game, direction: -1 | 1, now = Date.now(), amount?: number): Game {
  if (direction === -1 ? !game.plies.length : !game.future.length) return game
  let plies = [...game.plies]
  let future = [...game.future]
  if (direction === -1) {
    const count = amount ?? (gameBoard(game).turn() === game.config.player ? 2 : 1)
    future = [...plies.splice(Math.max(0, plies.length - count)), ...future]
  } else {
    plies = [...plies, ...future.splice(0, Math.min(amount ?? 2, future.length))]
  }
  const outcome = automaticOutcome(replay(game.fen, plies.map(p => p.uci)))
  const samples = game.training?.samples?.filter(row => row.ply <= plies.length)
  const best = samples?.reduce<{ ply: number; cp: number } | undefined>((result, row) => !result || row.cp > result.cp ? row : result, undefined)
  return { ...game, plies, future, outcome, paused: true, anchor: null, turnElapsed: 0, manualTurn: false, viewPly: null, technicalFailure: undefined,
    unrated: true, intervened: true, bookState: undefined,
    training: game.training && { ...game.training, samples, bestCp: best?.cp, bestAt: best?.ply },
    clock: plies.at(-1)?.clock ?? game.training?.startClock ?? clockStart(game.config), elapsed: plies.reduce((sum, ply) => sum + ply.spent, 0), updated: now }
}

export function formatClock(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

export function gamePgn(game: Game) {
  if (game.imported && game.pgn) return game.pgn.original
  const board = gameBoard(game)
  const header = { ...game.headers }
  delete header.FEN
  delete header.SetUp
  const tag = (text: string) => text.replace(/[\r\n"\\]/g, ' ')
  board.setHeader('Event', tag(header.Event ?? 'CHESS LAB'))
  const side = (color: Color) => {
    if (game.mode === 'manual' || game.mode !== 'engines' && game.config.player === color) return 'Вы'
    if (game.config.opponent?.concealed && !game.opponentRevealed && !game.outcome) return 'Скрытый соперник'
    const engine = game.mode === 'engines' && color === 'b' ? game.blackConfig?.engine ?? game.config.blackEngine ?? game.config.engine : game.config.engine
    const name = game.mode === 'engines' && color === 'b' ? game.blackConfig?.opponent?.name ?? game.config.blackEngineName :
      game.config.opponent?.name ?? game.config.engineName
    return name ?? (engine === 'maia' ? 'Maia Chess' : engine === 'stockfish' ? 'Stockfish' : engine)
  }
  board.setHeader('White', tag(header.White ?? side('w')))
  board.setHeader('Black', tag(header.Black ?? side('b')))
  for (const [key, value] of Object.entries(header)) if (/^\w+$/.test(key) && key !== 'Result') board.setHeader(key, tag(value))
  board.setHeader('Result', game.outcome ? game.outcome.winner === 'w' ? '1-0' : game.outcome.winner === 'b' ? '0-1' : '1/2-1/2' : '*')
  return board.pgn({ maxWidth: 90 })
}

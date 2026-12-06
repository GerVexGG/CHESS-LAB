import { Chess, type Color } from 'chess.js'
import { automaticOutcome, canMateOnFlag, opposite, play, replay, START, validatePosition } from './chess'
import type { Clock, Game, GameConfig, Style } from './types'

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

export function moveGame(game: Game, uci: string, now = Date.now()): Game {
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
  return { ...game, plies: [...game.plies, { uci, clock: next, spent: (game.turnElapsed ?? 0) + spent }], future: [], clock: next, turnElapsed: 0,
    updated: now, elapsed: game.elapsed + spent, anchor: outcome ? null : now, paused: Boolean(outcome), outcome }
}

export function stepGame(game: Game, direction: -1 | 1, now = Date.now()): Game {
  let plies = [...game.plies]
  let future = [...game.future]
  if (direction === -1) {
    const count = gameBoard(game).turn() === game.config.player ? 2 : 1
    future = [...plies.splice(Math.max(0, plies.length - count)), ...future]
  } else {
    plies = [...plies, ...future.splice(0, Math.min(2, future.length))]
  }
  const outcome = automaticOutcome(replay(game.fen, plies.map(p => p.uci)))
  return { ...game, plies, future, outcome, paused: true, anchor: null, turnElapsed: 0,
    clock: plies.at(-1)?.clock ?? clockStart(game.config), elapsed: plies.reduce((sum, ply) => sum + ply.spent, 0), updated: now }
}

export function formatClock(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

export function gamePgn(game: Game) {
  const board = gameBoard(game)
  const header = { ...game.headers }
  delete header.FEN
  delete header.SetUp
  const tag = (text: string) => text.replace(/[\r\n"\\]/g, ' ')
  board.setHeader('Event', tag(header.Event ?? 'CHESS LAB'))
  board.setHeader('White', tag(header.White ?? (game.config.player === 'w' ? 'Игрок' : game.config.engine)))
  board.setHeader('Black', tag(header.Black ?? (game.config.player === 'b' ? 'Игрок' : game.config.engine)))
  for (const [key, value] of Object.entries(header)) if (/^\w+$/.test(key) && key !== 'Result') board.setHeader(key, tag(value))
  board.setHeader('Result', game.outcome ? game.outcome.winner === 'w' ? '1-0' : game.outcome.winner === 'b' ? '0-1' : '1/2-1/2' : '*')
  return board.pgn({ maxWidth: 90 })
}

export function parsePgn(text: string): Game[] {
  if (!text.trim()) throw new Error('Файл PGN пуст.')
  const chunks = text.trim().split(/\r?\n\s*\r?\n(?=\[\w+\s+")/)
  return chunks.map(chunk => {
    const board = new Chess()
    try { board.loadPgn(chunk) } catch (error) {
      const move = String(error).match(/Invalid move[^:]*:\s*(.+)$/)?.[1]
      throw new Error(move ? 'Недопустимый ход в PGN: ' + move : 'Не удалось прочитать PGN. Проверьте текст партии и заголовки.')
    }
    const history = board.history({ verbose: true })
    const headers = board.getHeaders()
    const game = newGame({ ...defaultConfig, minutes: 0 }, history[0]?.before ?? board.fen())
    const end = headers.Result
    const outcome = automaticOutcome(board) ?? (end && end !== '*' ? {
      winner: end === '1-0' ? 'w' as const : end === '0-1' ? 'b' as const : undefined, reason: 'Результат PGN',
    } : undefined)
    return { ...game, headers, imported: true, outcome, plies: history.map(m => ({ uci: m.lan, spent: 0, clock: game.clock })) }
  })
}

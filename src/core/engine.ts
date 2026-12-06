import { invoke, isTauri } from '@tauri-apps/api/core'
import { Chess } from 'chess.js'
import { opposite, play, replay, START, values } from './chess'
import { clockAt } from './game'
import type { EngineId, EngineLine, EngineResult, Game, GameConfig } from './types'
import { useLab } from './store'
import { engineFor } from './workbench'

type Channel = 'game' | 'analysis' | 'coach' | 'compare-left' | 'compare-right' | `game:${string}`
type Request = {
  engine: EngineId; fen: string; moves: string[]; depth: number; timeMs: number; multiPv: number;
  threads: number; hash: number; elo?: number; skill?: number; roots?: string[]; syzygy?: string;
}
const cache = new Map<string, EngineResult>()
const jobs = new Map<Channel, string>()

export async function engineSearch(channel: Channel, partial: Pick<Request, 'fen'> & Partial<Request>, cached = true) {
  if (!isTauri()) throw new Error('Для UCI-движка запустите приложение Windows.')
  const request: Request = {
    engine: 'stockfish', moves: [], depth: 14, timeMs: 600, multiPv: 3, threads: 2,
    hash: 64, syzygy: useLab.getState().settings[0].syzygy, ...partial,
  }
  const key = JSON.stringify(request)
  const result = cached ? cache.get(key) : undefined
  if (result) return result
  const token = crypto.randomUUID()
  jobs.set(channel, token)
  try {
    const fresh = await invoke<EngineResult>('search_engine', { request: { channel, token, ...request } })
    if (jobs.get(channel) !== token) throw new Error('cancelled')
    if (cached) {
      if (cache.size >= 320) cache.delete(cache.keys().next().value!)
      cache.set(key, fresh)
    }
    return fresh
  } finally {
    if (jobs.get(channel) === token) jobs.delete(channel)
  }
}

export function stopEngine(channel: Channel) {
  const token = jobs.get(channel)
  if (isTauri() && token) {
    jobs.delete(channel)
    void invoke('cancel_engine', { channel, token }).catch(console.error)
  }
}

export function stopAllEngines() {
  for (const channel of jobs.keys()) stopEngine(channel)
}

export async function expediteEngine(channel: Channel) {
  const token = jobs.get(channel)
  if (!token || !isTauri()) return false
  return invoke<boolean>('expedite_engine', { channel, token }).catch(() => false)
}

export function score(line: EngineLine) {
  if (line.mate !== null) return Math.sign(line.mate || 1) * (1000 - Math.min(99, Math.abs(line.mate)))
  return line.centipawns ?? 0
}

export function displayScore(line?: EngineLine, sign = 1) {
  if (!line) return '—'
  if (line.mate !== null) return '#' + line.mate * sign
  const pawns = (line.centipawns ?? 0) * sign / 100
  return (pawns > 0 ? '+' : '') + pawns.toFixed(2)
}

export function chooseStyleMove(board: Chess, lines: EngineLine[], config: GameConfig, baseline?: string | null, random = Math.random) {
  const top = lines[0]
  if (!top) return
  if (top.mate !== null && top.mate > 0) return top.pv[0]
  const style = config.style
  const budget = 12 + style.risk * 1.15
  const slip = random() * 100 < style.mistakes
  const limited = lines.find(line => line.pv[0] === baseline)
  const target = limited ? Math.max(0, score(top) - score(limited)) : 0
  const allowed = target + budget + (slip ? 100 + Math.max(0, 1800 - config.elo) / 8 : 0)
  const color = board.turn()
  const candidates = lines.flatMap(line => {
    const loss = score(top) - score(line)
    if (loss > allowed) return []
    const child = new Chess(board.fen())
    const move = play(child, line.pv[0])
    if (!move) return []
    const threatened = child.get(move.to) && child.isAttacked(move.to, opposite(color))
    const defended = child.isAttacked(move.to, color)
    const captures = Boolean(move.captured)
    const sacrifice = threatened && !defended ? Math.max(0, values[move.piece] - (move.captured ? values[move.captured] : 0)) : 0
    const replies = child.moves({ verbose: true })
    const open = move.piece === 'p' && (move.from[0] === 'd' || move.from[0] === 'e') ? 1 : captures && move.piece === 'p' ? 0.7 : 0
    const exchange = captures && replies.some(reply => reply.to === move.to && reply.captured) ? 1 : 0
    const threat = move.san.includes('+') ? 1 : replies.length <= 15 ? 0.3 : 0
    const preference = (style.aggression - 50) * (threat * 0.7 + (captures ? 0.25 : 0)) +
      (style.exchange - 50) * exchange + (style.openness - 50) * open +
      (style.sacrifice - 50) * Math.min(1, sacrifice / 3)
    return [{ uci: line.pv[0], weight: preference - (slip ? -0.7 * loss : Math.abs(loss - target)) }]
  })
  return candidates.sort((a, b) => b.weight - a.weight)[0]?.uci ?? top.pv[0]
}

const repertoires: Record<string, string[][]> = {
  italian: [['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'g8f6']],
  queen: [['d2d4', 'd7d5', 'c2c4', 'e7e6'], ['d2d4', 'g8f6', 'c2c4', 'e7e6']],
  sicilian: [['e2e4', 'c7c5', 'g1f3', 'd7d6', 'd2d4', 'c5d4', 'f3d4', 'g8f6']],
}

export async function opponentMove(game: Game, channel: Channel = 'game', background = false, immediate = false, expedited = () => immediate) {
  const { config } = game
  const moves = game.plies.map(step => step.uci)
  const { depth, threads, hash, elo, style, max } = config
  const board = replay(game.fen, moves)
  const engine = engineFor(game, board.turn())
  const model = Math.min(1900, Math.max(1100, 1100 + Math.round((elo - 1100) / 200) * 200))
  const budget = Math.round(config.think * (max || engine === 'maia' ? 1 : 1.5 - style.speed / 100))
  const remaining = config.minutes ? clockAt(game, board.turn(), Date.now())[board.turn()] : 30_000
  const timeMs = Math.max(40, Math.min(30_000, budget, Math.floor(remaining - 220)))
  if (!immediate && !max && engine === 'stockfish' && game.fen === START) {
    const lines = repertoires[config.repertoire] ?? []
    const recipe = lines.find(line => moves.length < line.length && moves.every((move, index) => move === line[index]))
    if (recipe) return recipe[moves.length]
  }
  const styled = !max && !immediate && engine === 'stockfish'
  const result = await engineSearch(channel, {
    engine, fen: game.fen, moves, depth: background ? Math.min(depth, 12) : depth,
    timeMs: immediate ? Math.min(timeMs, 100) : background ? Math.min(timeMs, 300) : timeMs,
    multiPv: styled ? 6 : 1, threads: background ? 1 : threads, hash: background ? 16 : hash,
    elo: engine === 'maia' ? model : styled && elo >= 1320 ? elo : undefined,
    skill: styled && elo < 1320 ? Math.round(Math.max(0, (elo - 900) / 105)) : undefined,
  }, false)
  if (expedited()) return result.lines[0]?.pv[0] ?? result.bestMove
  return styled ? chooseStyleMove(board, result.lines, config, result.bestMove) ?? result.bestMove : result.bestMove
}

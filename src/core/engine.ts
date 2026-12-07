import { invoke, isTauri } from '@tauri-apps/api/core'
import { Chess } from 'chess.js'
import { opposite, play, replay, values } from './chess'
import { clockAt, pause } from './game'
import type { EngineEntry, EngineId, EngineLine, EngineResult, Game, GameConfig, ResourceLimits } from './types'
import { getEngine, useLab } from './store'
import { engineFor } from './workbench'
import { chooseBookMove, getOpeningBook, positionKey, weightedChoice } from './opening-book'

export type Channel = 'game' | 'analysis' | 'coach' | 'coach-tool' | 'compare-left' | 'compare-right' | 'diagnostic' | 'full-analysis' | `game:${string}`
type Request = {
  engine: EngineId; fen: string; moves: string[]; depth: number; timeMs: number; multiPv: number;
  threads: number; hash: number; elo?: number; skill?: number; roots?: string[]; syzygy?: string;
  entry?: EngineEntry; priority?: number; limits?: ResourceLimits;
  ollamaAddress?: string;
  idleSeconds?: number; oneShot?: boolean;
}
const cache = new Map<string, EngineResult>()
const jobs = new Map<Channel, string>()
export function engineCacheBytes() {
  return new TextEncoder().encode(JSON.stringify([...cache])).byteLength - 2
}
export function clearEngineCache() { cache.clear() }

export interface EngineAdapter {
  search(channel: Channel, request: Pick<Request, 'fen'> & Partial<Request>, cached?: boolean): Promise<EngineResult>
  cancel(channel: Channel): void
  restart(engine: EngineId): Promise<void>
}

export const localEngine: EngineAdapter = {
  search: engineSearch,
  cancel: stopEngine,
  async restart(engine) {
    cache.clear()
    await invoke('stop_engine_tasks', { engine })
  },
}

export async function engineSearch(channel: Channel, partial: Pick<Request, 'fen'> & Partial<Request>, cached = true) {
  if (!isTauri()) throw new Error('Для UCI-движка запустите приложение Windows.')
  const request: Request = {
    engine: 'stockfish', moves: [], depth: 14, timeMs: 600, multiPv: 3, threads: 2,
    hash: 64, syzygy: useLab.getState().settings[0].syzygy, ...partial,
  }
  request.entry ??= getEngine(request.engine)
  if (request.entry?.threadLimit) request.threads = Math.min(request.threads, request.entry.threadLimit)
  if (request.entry?.hashLimit) request.hash = Math.min(request.hash, request.entry.hashLimit)
  request.limits ??= useLab.getState().settings[0].limits
  request.idleSeconds ??= request.limits.idleSeconds
  request.oneShot ??= request.entry?.oneShot
  if (request.entry?.adapter === 'leela') request.ollamaAddress = useLab.getState().settings[0].llm.url
  request.priority ??= channel === 'diagnostic' || channel === 'coach' || channel === 'coach-tool' ? 1 : channel === 'full-analysis' ? 3 : channel.startsWith('game') ? 0 : 2
  if (request.entry?.disabled || request.entry?.removed) throw new Error('Движок отключён в библиотеке.')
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

export function stopCalculations() {
  const state = useLab.getState()
  for (const game of state.games) if (game.anchor !== null) state.updateGame(pause(game))
  stopAllEngines()
  if (isTauri()) {
    void invoke('stop_engine_tasks', { engine: null }).catch(console.error)
    void invoke('ollama_cancel_active').catch(console.error)
  }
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
    if (loss > Math.min(allowed, config.maxLoss ?? 180)) return []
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
    const development = ['b', 'n'].includes(move.piece) && move.from[1] === (color === 'w' ? '1' : '8') ? 1 : 0
    const preference = (style.aggression - 50) * (threat * 0.7 + (captures ? 0.25 : 0)) +
      (style.exchange - 50) * exchange + (style.openness - 50) * open +
      (style.sacrifice - 50) * Math.min(1, sacrifice / 3) + development * (style.openness > 50 ? 8 : 15)
    return [{ uci: line.pv[0], weight: preference - (slip ? -0.7 * loss : Math.abs(loss - target)) }]
  })
  const sorted = candidates.sort((a, b) => b.weight - a.weight)
  const diversity = (config.diversity ?? 0) / 100
  if (!diversity || config.policy === 'strong' || random() >= diversity) return sorted[0]?.uci ?? top.pv[0]
  const softness = config.policy === 'random' ? 108 : config.policy === 'risk' ? 85 : 38
  return weightedChoice(sorted, candidate => Math.exp(Math.max(-12, (candidate.weight - sorted[0].weight) / softness)), random)?.uci ?? top.pv[0]
}

type TurnChoice = {
  uci: string | null; key: string; book: NonNullable<Game['bookState']>
}

export async function opponentMove(game: Game, channel: Channel = 'game', background = false, immediate = false,
  expedited = () => immediate, valid = () => true) {
  const { config } = game
  const moves = game.plies.map(step => step.uci)
  const { depth, threads, hash, elo, style, max } = config
  const board = replay(game.fen, moves)
  const engine = engineFor(game, board.turn())
  const state = useLab.getState()
  const entry = getEngine(engine, state)
  const fixedOptions = game.mode === 'engines' && board.turn() === 'b' ? config.blackNativeOptions : config.nativeOptions
  const key = engine + '|' + positionKey(board)
  const visits = state.bookVisits.find(row => row.id === key)
  const model = Math.min(1900, Math.max(1100, 1100 + Math.round((elo - 1100) / 200) * 200))
  const budget = Math.round(config.think * (max || engine === 'maia' ? 1 : 1.5 - style.speed / 100))
  const remaining = config.minutes ? clockAt(game, board.turn(), Date.now())[board.turn()] : 30_000
  const timeMs = Math.max(40, Math.min(30_000, config.timePolicy === 'clock' ? Math.min(budget, remaining / 30) : budget, Math.floor(remaining - 220)))
  const hasBook = !max && !immediate && config.repertoire !== 'any'
  if (hasBook) {
    const books = await getOpeningBook(state.customOpenings)
    if (!valid()) throw Error('cancelled')
    const personal = new Set(state.openings.filter(row => row.repertoire).map(row => row.id))
    const options = books.flatMap(book => book.options(board, moves, config, personal, visits))
    const rare = ['anti', 'adaptive'].includes(config.repertoire) || ['anti', 'rare'].includes(config.policy ?? '')
    const picked = chooseBookMove(options, config.repertoire === 'random', rare)
    if (picked && !expedited()) {
      let accepted = true
      if ((config.bookGuard ?? 0) > 0) {
        const basis = { fen: game.fen, moves, depth: 13, timeMs: background ? 115 : 200, multiPv: 1, threads: 1, hash: 16 }
        const base = await engineSearch(channel, basis)
        if (!valid()) throw Error('cancelled')
        const candidate = await engineSearch(channel, { ...basis, roots: [picked.uci] })
        accepted = Boolean(base.lines[0] && candidate.lines[0] && score(base.lines[0]) - score(candidate.lines[0]) <= config.bookGuard!)
      }
      if (accepted && !expedited()) return { uci: picked.uci, key, book: { kind: picked.exact ? 'book' : 'transposition', name: picked.name } } satisfies TurnChoice
    }
  }
  if (!valid()) throw Error('cancelled')
  const styled = !max && !immediate && entry?.adapter !== 'maia' && entry?.adapter !== 'maia3' &&
    (engine === 'stockfish' && config.diversity === undefined || (config.diversity ?? 0) > 0 && config.policy !== 'strong')
  const guard = entry?.adapter === 'maia3' && config.humanGuard && !max && !immediate && !background
  const result = await engineSearch(channel, {
    engine, entry: entry && fixedOptions ? { ...entry, options: fixedOptions } : entry,
    fen: game.fen, moves, depth: background ? Math.min(depth, 12) : depth, priority: background ? 4 : 0,
    timeMs: immediate ? Math.min(timeMs, 100) : background ? Math.min(timeMs, 300) : timeMs,
    multiPv: styled ? 6 : guard ? 4 : 1, threads: background ? 1 : threads, hash: background ? 16 : hash,
    elo: engine === 'maia' ? model : !max && (elo >= 1320 || entry?.adapter === 'maia3') ? elo : undefined,
    skill: !max && elo < 1320 ? Math.round(Math.max(0, (elo - 900) / 105)) : undefined,
  }, false)
  if (guard && !expedited() && valid() && result.bestMove) {
    const check = { fen: game.fen, moves, depth: 14, timeMs: 160, multiPv: 1, threads: 1, hash: 16 }
    const reference = (await engineSearch(channel, check)).lines[0]
    const preferred = [...new Set([result.bestMove, ...result.lines.map(line => line.pv[0])])]
      .filter(uci => board.moves({ verbose: true }).some(move => move.lan === uci))
    if (reference) {
      for (const uci of preferred) {
        if (!valid()) throw Error('cancelled')
        if (expedited()) break
        const candidate = (await engineSearch(channel, { ...check, roots: [uci] })).lines[0]
        if (candidate && score(reference) - score(candidate) <= (config.maxLoss ?? 110)) {
          return { uci, key, book: { kind: hasBook ? 'out' : 'engine' } } satisfies TurnChoice
        }
      }
      return { uci: reference.pv[0], key, book: { kind: hasBook ? 'out' : 'engine' } } satisfies TurnChoice
    }
  }
  const lines = result.lines.filter(row => {
    if (!visits || !['anti', 'rare'].includes(config.policy ?? '') || !styled) return true
    if (score(result.lines[0]) - score(row) > (config.maxLoss ?? 110)) return false
    return (visits.moves[row.pv[0]] ?? 0) < (visits.moves[result.lines[0]?.pv[0]] ?? 0) || row === result.lines[0]
  })
  const alternate = styled && ['anti', 'rare'].includes(config.policy ?? '') && lines.length > 1 && Math.random() < (config.diversity ?? 0) / 100 ?
    weightedChoice(lines, line => 1 / (1 + (visits?.moves[line.pv[0]] ?? 0)) ** 2)?.pv[0] : undefined
  const uci = expedited() ? result.lines[0]?.pv[0] ?? result.bestMove : alternate ??
    (styled ? chooseStyleMove(board, lines, config, result.bestMove) ?? result.bestMove : result.bestMove)
  return { uci, key, book: { kind: hasBook ? 'out' : 'engine' } } satisfies TurnChoice
}

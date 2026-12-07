import type { Chess } from 'chess.js'
import { engineSearch, type Channel } from './engine'
import { getEngine } from './store'
import type { EngineLine, EngineResult } from './types'
import type { PolicyMove } from './opponent-types'

export function legalPolicy(board: Chess, result: EngineResult): PolicyMove[] {
  const legal = new Set(board.moves({ verbose: true }).map(move => move.lan))
  const distribution = result.policy ?? []
  if (distribution.length === legal.size && new Set(distribution.map(row => row.uci)).size === legal.size &&
      distribution.every(row => legal.has(row.uci) && Number.isFinite(row.probability) && row.probability >= 0 && row.probability <= 1) &&
      Math.abs(distribution.reduce((sum, row) => sum + row.probability, 0) - 1) < .002) {
    return [...distribution].sort((a, b) => b.probability - a.probability).map((row, index) => ({ ...row, rank: index + 1 }))
  }
  return [...new Set([...result.lines.map(row => row.pv[0]), result.bestMove].filter((move): move is string =>
    Boolean(move && legal.has(move))))].map((uci, index) => ({ uci, rank: index + 1 }))
}

export async function humanPolicy(channel: Channel, board: Chess, request: { fen: string; moves: string[]; elo: number; timeMs: number; priority?: number },
  model = 'maia3', alive: () => boolean = () => true) {
  const entry = getEngine(model)
  if (!entry || entry.disabled || !['maia','maia3'].includes(entry.adapter) || entry.adapter === 'maia3' && !entry.exe) return []
  const options = { ...request, engine: model, entry, depth: 6, threads: 1, hash: 16, multiPv: 8 }
  if (entry.adapter === 'maia3') {
    try {
      const full = legalPolicy(board, await engineSearch(channel, { ...options, humanPolicy: true }))
      if (full.length && full[0].probability != null) return full
    } catch (error) {
      if (!alive() || String(error).includes('cancelled')) throw Error('cancelled')
    }
  }
  if (!alive()) throw Error('cancelled')
  return legalPolicy(board, await engineSearch(channel, options))
}

export function humanFinding(loss: number, rank?: number) {
  const natural = rank == null ? 'нет ранга модели' : rank <= 3 ? 'среди первых кандидатов Maia' : 'редкий кандидат Maia'
  const label = rank == null ? 'Доступна оценка Stockfish' : loss <= 20
    ? rank <= 3 ? 'Сильный и естественный' : 'Сильный, редко предлагаемый'
    : loss >= 100 && rank <= 3 ? 'Естественная ошибка' : loss < 65 ? 'Обоснованная альтернатива' : 'Заметная потеря'
  return { label, natural }
}

export function objectiveLoss(best: EngineLine, candidate: EngineLine) {
  if (best.pv[0] === candidate.pv[0]) return 0
  const value = (line: EngineLine) => line.mate == null ? Math.max(-9900, Math.min(line.centipawns ?? 0, 9900)) :
    Math.sign(line.mate || 1) * (10000 - Math.min(99, Math.abs(line.mate)))
  return Math.max(0, value(best) - value(candidate))
}

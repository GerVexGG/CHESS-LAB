import { Chess } from 'chess.js'
import { fenKey, play, START } from '../core/chess'
import type { Game, Opening } from '../core/types'
import { isPersonalGame } from './errors'

export type OpeningGap = {
  key: string
  openingId: string
  name: string
  eco: string
  fen: string
  divergedAt: number
  expected: string[]
  games: string[]
}

export function openingGaps(games: Game[], openings: Opening[], repertoireIds: Set<string>): OpeningGap[] {
  const repertoire = new Map<string, { opening: Opening; moves: Set<string> }>()
  for (const opening of openings) {
    if (!repertoireIds.has(opening.id)) continue
    const board = new Chess()
    for (const move of opening.moves) {
      const key = fenKey(board.fen())
      if (!play(board, move)) break
      const entry = repertoire.get(key) ?? { opening, moves: new Set<string>() }
      entry.moves.add(move)
      repertoire.set(key, entry)
    }
  }

  const gaps = new Map<string, OpeningGap>()
  for (const game of games) {
    if (!isPersonalGame(game) || game.fen !== START || !game.outcome || game.technicalFailure || game.intervened ||
        game.outcome.reason === 'Партия прервана' || game.plies.some(ply => ply.source === 'override' || ply.source === 'expedited')) continue
    const board = new Chess()
    for (const [index, ply] of game.plies.entries()) {
      const fen = board.fen()
      const key = fenKey(fen)
      const entry = board.turn() === game.config.player ? repertoire.get(key) : undefined
      if (!play(board, ply.uci)) break
      if (!entry || entry.moves.has(ply.uci)) continue
      const gap = gaps.get(key) ?? {
        key, openingId: entry.opening.id, name: entry.opening.name, eco: entry.opening.eco,
        fen, divergedAt: index + 1, expected: [...entry.moves], games: [],
      }
      if (!gap.games.includes(game.id)) gap.games.push(game.id)
      gaps.set(key, gap)
      break
    }
  }
  return [...gaps.values()].sort((a, b) => b.games.length - a.games.length)
}

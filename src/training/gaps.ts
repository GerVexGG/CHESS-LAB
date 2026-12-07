import { replay, START } from '../core/chess'
import { identifyOpening, openingIndex } from '../core/study'
import type { Game, Opening } from '../core/types'

// ---------------------------------------------------------------------------
// Обнаружение пробелов в дебютном репертуаре по сыгранным партиям.
//
// Для каждой завершённой партии из начальной позиции определяется самая
// глубокая линия каталога, с которой совпадают ходы. Если партия отклоняется
// от теории до конца линии, фиксируется пробел: пользователь не знает
// продолжения в этой точке.
// ---------------------------------------------------------------------------

export type OpeningGap = {
  openingId: string
  name: string
  eco: string
  /** Номер полухода, на котором партия отошла от линии (1-индексация). */
  divergedAt: number
  /** Полная длина линии в каталоге. */
  lineLength: number
  /** Продолжение теории, которое стоит изучить. */
  expected: string[]
  /** Партии, в которых встретился пробел. */
  games: { id: string; at: number; result: 'win' | 'loss' | 'draw' }[]
  /** Находится ли линия в репертуаре пользователя. */
  inRepertoire: boolean
}

export function openingGaps(
  games: Game[],
  openings: Opening[],
  repertoireIds: Set<string>,
): OpeningGap[] {
  const index = openingIndex(openings)
  const played = games.filter(game => game.fen === START && game.outcome && game.plies.length >= 2)
  const gaps = new Map<string, OpeningGap>()

  for (const game of played) {
    const moves = game.plies.map(ply => ply.uci)
    const opening = identifyOpening(game, index)
    if (!opening || opening.custom) continue

    // Найти, на каком полуходе партия отошла от линии каталога.
    const board = replay(START, moves)
    const history = board.history({ verbose: true })
    let divergedAt = -1
    const limit = Math.min(opening.moves.length, moves.length)
    for (let i = 0; i < limit; i++) {
      if (opening.moves[i] !== moves[i]) {
        divergedAt = i + 1
        break
      }
    }
    // Партия короче линии, но совпадает по пройденным ходам — пробела нет.
    if (divergedAt === -1 && moves.length < opening.moves.length) continue
    // Партия полностью прошла линию — теории хватает.
    if (divergedAt === -1) continue

    const entry = gaps.get(opening.id) ?? {
      openingId: opening.id,
      name: opening.name,
      eco: opening.eco,
      divergedAt,
      lineLength: opening.moves.length,
      expected: opening.moves.slice(divergedAt - 1),
      games: [],
      inRepertoire: repertoireIds.has(opening.id),
    }
    entry.games.push({
      id: game.id,
      at: game.created,
      result: game.outcome?.winner === undefined ? 'draw' : game.outcome.winner === game.config.player ? 'win' : 'loss',
    })
    gaps.set(opening.id, entry)
  }

  return [...gaps.values()].sort((a, b) => b.games.length - a.games.length)
}

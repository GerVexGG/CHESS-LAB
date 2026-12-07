import type { Color } from 'chess.js'
import type { ReviewedMove } from './types'

// ---------------------------------------------------------------------------
// Точность игры. Прозрачная методика CHESS LAB, от 0 до 100%.
//
// Точность отдельного хода:
//   accuracy(loss) = 100 * exp(-loss / SCALE),  SCALE = 260
//   loss 0 → 100 %, 50 → 82 %, 100 → 68 %, 200 → 46 %.
//
// Это собственная шкала, а не CAPS2 и не официальный показатель Chess.com.
// Точность партии (или фазы) — среднее по ходам стороны в этом разрезе.
// Реализация преимущества — средняя точность в позициях с перевесом
// (win >= 0.5), качество защиты — средняя точность в худших позициях
// (loss >= 0.5). При отсутствии ходов возвращается null.
// ---------------------------------------------------------------------------

export const ACCURACY_SCALE = 260

export function moveAccuracy(loss: number): number {
  return Math.round(100 * Math.exp(-Math.max(0, loss) / ACCURACY_SCALE) * 10) / 10
}

export const average = (numbers: number[]): number | null =>
  numbers.length ? numbers.reduce((a, b) => a + b, 0) / numbers.length : null

export function colorMoves(moves: ReviewedMove[], color: Color): ReviewedMove[] {
  return moves.filter(move => move.color === color)
}

/** Средняя точность по набору ходов (null при пустом наборе). */
export function movesAccuracy(moves: ReviewedMove[]): number | null {
  return average(moves.map(move => moveAccuracy(move.loss)))
}

export type PhaseAccuracy = { opening: number | null; middle: number | null; end: number | null }

/** Средняя точность по фазам партии. */
export function phaseAccuracy(moves: ReviewedMove[]): PhaseAccuracy {
  return {
    opening: movesAccuracy(moves.filter(move => move.phase === 'opening')),
    middle: movesAccuracy(moves.filter(move => move.phase === 'middle')),
    end: movesAccuracy(moves.filter(move => move.phase === 'end')),
  }
}

/** Реализация преимущества: средняя точность в выигранных позициях. */
export function conversion(moves: ReviewedMove[]): number | null {
  const winning = moves.filter(move => move.wdlBefore.win >= 0.5)
  return movesAccuracy(winning)
}

/** Качество защиты: средняя точность в худших позициях. */
export function defense(moves: ReviewedMove[]): number | null {
  const losing = moves.filter(move => move.wdlBefore.loss >= 0.5)
  return movesAccuracy(losing)
}

/** Средняя потеря оценки по набору ходов. */
export function averageLoss(moves: ReviewedMove[]): number | null {
  return average(moves.map(move => move.loss))
}

/** Число критических ошибок (зевков и упущенных возможностей). */
export function criticalCount(moves: ReviewedMove[]): number {
  return moves.filter(move => move.category === 'blunder' || move.category === 'miss').length
}

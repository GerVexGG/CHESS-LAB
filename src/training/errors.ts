import { Chess } from 'chess.js'
import { play } from '../core/chess'
import type { Game, MoveReview } from '../core/types'
import type { ClassifiedError, ErrorCategory } from './types'

// ---------------------------------------------------------------------------
// Классификация шахматных ошибок на основе разборов Stockfish (MoveReview).
//
// Ключевой принцип: «подтверждённая» причина отделяется от «приблизительной
// интерпретации». Первичная категория опирается на структурные сигналы,
// которые непосредственно присутствуют в разборе (фаза партии, пропущенный
// форсированный мат, риск потери фигуры, взятие, шах/мат в пояснении).
// Остальные категории перечисляются как приблизительные.
// ---------------------------------------------------------------------------

/** Потеря оценки, с которой ход считается существенной ошибкой. */
export const ERROR_LOSS_THRESHOLD = 50

const notePatterns: [RegExp, ErrorCategory][] = [
  [/форсированный мат|мат/, 'missedTactic'],
  [/взять фигуру|заберёт фигуру|потер/i, 'materialLoss'],
  [/шах/, 'kingSafety'],
]

/** Определяет, было ли сыгранное ход взятием. */
function wasCapture(move: MoveReview): boolean {
  try {
    const board = new Chess(move.fen)
    const played = play(board, move.move)
    return Boolean(played?.captured)
  } catch {
    return false
  }
}

/**
 * Классифицирует один ошибочный ход из разбора.
 * Возвращает undefined, если ход не является существенной ошибкой игрока.
 */
export function classifyMove(
  game: Game | undefined,
  move: MoveReview,
): ClassifiedError | undefined {
  const loss = move.loss ?? 0
  if (loss < ERROR_LOSS_THRESHOLD && !move.missedMate && !move.materialRisk) return undefined

  const phase = move.phase
  const capture = wasCapture(move)
  const notes = move.note ?? ''

  // Набор приблизительных интерпретаций по слабым сигналам.
  const approximate: ErrorCategory[] = []
  for (const [pattern, category] of notePatterns) {
    if (pattern.test(notes) && !approximate.includes(category)) approximate.push(category)
  }
  if (loss >= 200) {
    approximate.push('missedTactic')
    approximate.push('conversion')
  }

  // Первичная категория по сильным сигналам.
  let category: ErrorCategory
  let confirmed = true
  if (phase === 'opening') {
    category = 'opening'
  } else if (phase === 'end') {
    category = loss >= 200 || move.missedMate ? 'conversion' : 'endgame'
  } else if (move.missedMate) {
    category = 'missedTactic'
  } else if (move.materialRisk) {
    category = 'materialLoss'
  } else if (capture && loss >= 100) {
    category = 'badExchange'
  } else {
    // Слабый сигнал: используем наиболее сильную приблизительную интерпретацию.
    category = approximate[0] ?? 'missedThreat'
    confirmed = false
  }

  if (approximate.includes(category)) approximate.splice(approximate.indexOf(category), 1)

  const own = game && !game.imported && game.mode !== 'manual' && game.mode !== 'engines'
  return {
    ...move,
    gameId: game?.id ?? '',
    category,
    approximate,
    confirmed,
    at: game?.created ?? 0,
    gameLabel: own ? (game.title ?? 'Партия против движка') : (game?.title ?? 'Импортированная партия'),
  }
}

/** Классифицирует все существенные ошибки игрока по всем разборам. */
export function classifyErrors(games: Game[], reviews: import('../core/types').Review[]): ClassifiedError[] {
  const playerByGame = new Map(
    games.filter(game => !game.imported && game.mode !== 'manual' && game.mode !== 'engines')
      .map(game => [game.id, game.config.player]),
  )
  const result: ClassifiedError[] = []
  for (const review of reviews) {
    const game = games.find(row => row.id === review.id)
    const ownColor = playerByGame.get(review.id)
    const moves = ownColor
      ? review.moves.filter(move => move.color === ownColor && (game?.plies[move.ply - 1]?.source !== 'override'))
      : review.moves
    for (const move of moves) {
      const classified = classifyMove(game, move)
      if (classified) result.push(classified)
    }
  }
  return result.sort((a, b) => b.loss - a.loss)
}

/** Агрегация ошибок по категориям для панелей статистики. */
export function errorBreakdown(errors: ClassifiedError[]) {
  const total = errors.length
  const byCategory = new Map<ErrorCategory, { count: number; loss: number; confirmed: number }>()
  const byPhase = { opening: 0, middle: 0, end: 0 }
  for (const error of errors) {
    const row = byCategory.get(error.category) ?? { count: 0, loss: 0, confirmed: 0 }
    row.count++
    row.loss += error.loss
    if (error.confirmed) row.confirmed++
    byCategory.set(error.category, row)
    byPhase[error.phase]++
  }
  return { total, byCategory, byPhase }
}

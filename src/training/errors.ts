import { Chess } from 'chess.js'
import { play, replay } from '../core/chess'
import type { Game, MoveReview, Review } from '../core/types'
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
  [/форсированный мат(?:[ .,!]|$)/i, 'missedTactic'],
  [/взять фигуру|заберёт фигуру/i, 'materialLoss'],
  [/шах(?:[ .,!]|$)/i, 'kingSafety'],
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
  const playedScore = move.color === 'w' ? move.score : -move.score
  const lostAdvantage = move.bestScore != null && move.bestScore >= 180 && playedScore < 100 && loss >= 100
  if (phase === 'opening' && loss >= 100 && !move.materialRisk) approximate.push('development')

  // Первичная категория по сильным сигналам.
  let category: ErrorCategory
  let confirmed = true
  if (move.missedMate) {
    category = 'missedTactic'
  } else if (phase === 'opening') {
    category = 'opening'
  } else if (phase === 'end') {
    category = lostAdvantage ? 'conversion' : 'endgame'
  } else if (move.materialRisk) {
    category = 'materialLoss'
    confirmed = false
  } else if (capture && loss >= 100) {
    category = 'badExchange'
    confirmed = false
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

export function isPersonalGame(game: Game) {
  return !game.imported && game.mode !== 'manual' && game.mode !== 'engines'
}

export function personalReviews(games: Game[], reviews: Review[]) {
  const byId = new Map(games.filter(isPersonalGame).map(game => [game.id, game]))
  return reviews.flatMap(review => {
    const game = byId.get(review.id)
    if (!game) return []
    const history = replay(game.fen, game.plies.map(ply => ply.uci)).history({ verbose: true })
    const moves = review.moves.filter(move => {
      const at = move.ply - 1
      const played = history[at]
      const source = game.plies[at]?.source
      return move.color === game.config.player && played?.lan === move.move && played.before === move.fen &&
        (source === 'player' || source === undefined)
    })
    return [{ game, moves }]
  })
}

export function classifyErrors(games: Game[], reviews: Review[]): ClassifiedError[] {
  return personalReviews(games, reviews)
    .flatMap(({ game, moves }) => moves.flatMap(move => classifyMove(game, move) ?? []))
    .sort((a, b) => b.loss - a.loss)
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

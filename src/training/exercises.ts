import { Chess } from 'chess.js'
import { play } from '../core/chess'
import type { Game } from '../core/types'
import type { ClassifiedError } from './types'
import type { Exercise, ExerciseAttempt, SkillId } from './types'

// ---------------------------------------------------------------------------
// Упражнения из собственных партий. Ошибка пользователя превращается в
// позицию, где он должен самостоятельно найти более сильный ход.
//
// Приём ответа не требует совпадения с первой линией Stockfish: принимаются
// равноценные сильные продолжения в пределах допустимой потери оценки.
// ---------------------------------------------------------------------------

/** Допустимая потеря оценки (в сантипешках) для равноценного решения. */
export const EQUAL_LOSS_TOLERANCE = 50

/** Сопоставление категории ошибки с навыком. */
export function skillForError(category: ClassifiedError['category']): SkillId {
  switch (category) {
    case 'opening': return 'openings'
    case 'endgame': return 'endgames'
    case 'conversion': return 'conversion'
    case 'materialLoss': case 'missedThreat': case 'missedTactic': case 'badExchange': return 'tactics'
    case 'kingSafety': return 'kingSafety'
    case 'development': return 'openings'
    default: return 'tactics'
  }
}

/** Создаёт упражнение из ошибочного хода разобранной партии. */
export function exerciseFromError(game: Game | undefined, error: ClassifiedError): Exercise {
  const color = error.color
  const sideName = color === 'w' ? 'белых' : 'чёрных'
  const explanation = [
    `В позиции перед вашим ходом ${error.san} (${sideName}) оценка снизилась на ${error.loss} сантипешек.`,
    'Найдите более сильное продолжение за ' + sideName + '.',
  ].filter(Boolean).join(' ')
  return {
    id: crypto.randomUUID(),
    kind: 'error',
    fen: error.fen,
    color,
    moves: solutionLine(error.fen, error.bestLine?.[0] === error.best ? error.bestLine : [error.best]),
    alternatives: [],
    source: { kind: 'game', id: game?.id ?? '', label: game?.title ?? (game?.id ? 'Партия' : 'Разбор') },
    category: error.category,
    skill: skillForError(error.category),
    explanation,
    created: Date.now(),
    attempts: [],
  }
}

/**
 * Проверяет ход пользователя. Возвращает «верно», если ход совпадает с
 * основным решением, с одним из равноценных вариантов, или если движок
 * подтверждает, что ход в пределах допустимой потери оценки.
 *
 * evaluateFn(uci) должен вернуть потерю оценки хода в сантипешках
 * (0 — лучший ход, положительное — насколько ход слабее), либо null,
 * если движок недоступен.
 */
export function checkExerciseMove(
  exercise: Exercise,
  uci: string,
  evaluate?: (uci: string) => Promise<number | null> | number | null,
): boolean | Promise<boolean> {
  const board = new Chess(exercise.fen)
  const legal = board.moves({ verbose: true }).some(move => move.lan === uci)
  if (!legal) return false
  if (exercise.moves[0] === uci || exercise.alternatives.includes(uci)) return true
  if (!evaluate) return false
  // Асинхронная проверка движком равноценного сильного продолжения.
  const result = evaluate(uci)
  if (result instanceof Promise) {
    return result.then(loss => loss != null && loss >= 0 && loss <= EQUAL_LOSS_TOLERANCE)
  }
  return result != null && result >= 0 && result <= EQUAL_LOSS_TOLERANCE
}

/** Применяет линию решения и возвращает следующие позиции для показа. */
export function solutionLine(fen: string, moves: string[]): string[] {
  const board = new Chess(fen)
  const legal: string[] = []
  for (const move of moves) {
    if (!play(board, move)) break
    legal.push(move)
  }
  return legal
}

/** Добавляет попытку решения к упражнению (не изменяет исходный объект). */
export function recordAttempt(exercise: Exercise, attempt: ExerciseAttempt): Exercise {
  return { ...exercise, attempts: [...exercise.attempts, attempt].slice(-200) }
}

/** Число попыток решения (уникальных подходов) для упражнения. */
export function attemptCount(exercise: Exercise) {
  return exercise.attempts.length
}

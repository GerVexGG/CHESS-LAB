import type { MemoryState, ReviewGrade } from './types'

// ---------------------------------------------------------------------------
// Интервальное повторение по алгоритму FSRS-5 (Free Spaced Repetition
// Scheduler, версия 5). Самодостаточная реализация с опубликованными
// параметрами по умолчанию, чтобы не добавлять внешнюю зависимость.
//
// Источник формул и весов: open-spaced-repetition / awesome-fsrs,
// «The Algorithm» (FSRS-5), и библиотека ts-fsrs (models/fsrs-5).
//
// Модель хранит для каждой карточки состояние памяти (сложность D и
// стабильность S) и предсказывает вероятность вспоминания R через
// заданное число дней. Оценка ответа (Grade 1–4) обновляет состояние.
// ---------------------------------------------------------------------------

export const FSRS5_WEIGHTS: readonly number[] = Object.freeze([
  0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046,
  1.54575, 0.1192, 1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315,
  2.9898, 0.51655, 0.6621,
])

export const S_MIN = 0.001
export const S_MAX = 36_500
export const D_MIN = 1
export const D_MAX = 10
/** Целевая вероятность вспоминания (request retention). */
export const REQUEST_RETENTION = 0.9
/** Коэффициент кривой забывания FSRS-5: R(t,S) = (1 + FACTOR·t/S)^(−1/2). */
export const DECAY = 0.5
export const FACTOR = 19 / 81

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** Вероятность вспоминания через elapsedDays дней при стабильности S. */
export function retrievability(elapsedDays: number, stability: number): number {
  const s = Math.max(S_MIN, stability)
  return Math.pow(1 + (FACTOR * Math.max(0, elapsedDays)) / s, -DECAY)
}

/** Интервал (в днях), через который вероятность вспоминания падает до retention. */
export function intervalDays(stability: number, retention = REQUEST_RETENTION): number {
  const s = Math.max(S_MIN, stability)
  // I(r,S) = (81·S / 19) · (r^(−2) − 1)
  const days = (81 * s / 19) * (Math.pow(retention, -2) - 1)
  return Math.min(S_MAX, Math.max(1, Math.round(days)))
}

/** Начальное состояние памяти после первой оценки. */
export function initState(grade: ReviewGrade): MemoryState {
  const w = FSRS5_WEIGHTS
  const g = clamp(grade, 1, 4)
  const stability = clamp(w[g - 1], S_MIN, S_MAX)
  const difficulty = clamp(w[4] - Math.exp(w[5] * (g - 1)) + 1, D_MIN, D_MAX)
  return { difficulty, stability }
}

/** Следующее состояние памяти после оценки grade через elapsedDays. */
export function nextState(state: MemoryState, elapsedDays: number, grade: ReviewGrade): MemoryState {
  const w = FSRS5_WEIGHTS
  const g = clamp(grade, 1, 4)
  if (!state || !isFinite(state.difficulty) || !isFinite(state.stability)) return initState(grade)
  const d = clamp(state.difficulty, D_MIN, D_MAX)
  const s = clamp(state.stability, S_MIN, S_MAX)
  const r = retrievability(elapsedDays, s)

  // Сложность с линейным демпфированием и возвратом к среднему D0(4).
  const deltaD = -w[6] * (g - 3)
  const nextD = d + deltaD * ((D_MAX - d) / 9)
  const d0Easy = clamp(w[4] - Math.exp(w[5] * (4 - 1)) + 1, D_MIN, D_MAX)
  const difficulty = clamp(w[7] * d0Easy + (1 - w[7]) * nextD, D_MIN, D_MAX)

  // Стабильность после ответа.
  let stability: number
  if (elapsedDays <= 0) {
    stability = clamp(s * Math.exp(w[17] * (g - 3 + w[18])), S_MIN, S_MAX)
  } else if (g === 1) {
    // Забывание: S_f с ограничением сверху C = S·exp(−w17·w18).
    const cap = s * Math.exp(-w[17] * w[18])
    const sf = w[11] * Math.pow(d, -w[12]) * (Math.pow(s + 1, w[13]) - 1) * Math.exp(w[14] * (1 - r))
    stability = clamp(Math.min(sf, cap), S_MIN, S_MAX)
  } else {
    const hardPenalty = g === 2 ? w[15] : 1
    const easyBoost = g === 4 ? w[16] : 1
    const sr = s * (1 + Math.exp(w[8]) * (11 - d) * Math.pow(s, -w[9]) *
      (Math.exp(w[10] * (1 - r)) - 1) * hardPenalty * easyBoost)
    stability = clamp(sr, S_MIN, S_MAX)
  }
  return { difficulty, stability }
}

/**
 * Переводит исход решения упражнения в оценку FSRS.
 * Учитываются правильность, подсказки и количество попыток.
 */
export function gradeFromOutcome(input: {
  success: boolean
  hinted: boolean
  attempts: number
}): ReviewGrade {
  if (!input.success) return 1
  if (input.hinted || input.attempts > 1) return 2
  return 3
}

/** Полный шаг повторения: новое состояние, интервал и новая дата. */
export function scheduleReview(
  state: MemoryState | null,
  lastReview: number,
  outcome: { success: boolean; hinted: boolean; attempts: number },
  now = Date.now(),
) {
  const grade = gradeFromOutcome(outcome)
  const elapsedDays = state && lastReview ? Math.max(0, Math.floor((now - lastReview) / 86_400_000)) : 0
  const next = state ? nextState(state, elapsedDays, grade) : initState(grade)
  const interval = intervalDays(next.stability)
  return { state: next, grade, elapsedDays, interval, due: now + interval * 86_400_000 }
}

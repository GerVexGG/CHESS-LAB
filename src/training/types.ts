import type { Color } from 'chess.js'
import type { Label, MoveReview } from '../core/types'

// ---------------------------------------------------------------------------
// Карта навыков (11 измерений). Оценки вычисляются только из реальных данных.
// ---------------------------------------------------------------------------
export type SkillId =
  | 'tactics' | 'openings' | 'strategy' | 'attack' | 'defense' | 'endgames'
  | 'conversion' | 'calculation' | 'time' | 'kingSafety' | 'pawns'

export const SKILLS: { id: SkillId; name: string; description: string }[] = [
  { id: 'tactics', name: 'Тактика', description: 'Комбинации, вилки, связки, матовые мотивы' },
  { id: 'openings', name: 'Дебюты', description: 'Знание теории и точность первых ходов' },
  { id: 'strategy', name: 'Стратегия', description: 'Планы, позиционная игра, улучшение фигур' },
  { id: 'attack', name: 'Атака', description: 'Атака на короля и создание угроз' },
  { id: 'defense', name: 'Защита', description: 'Отражение угроз и игра в худших позициях' },
  { id: 'endgames', name: 'Эндшпили', description: 'Техника окончаний и реализация' },
  { id: 'conversion', name: 'Реализация преимущества', description: 'Превращение перевеса в победу' },
  { id: 'calculation', name: 'Расчёт вариантов', description: 'Точность форсированного расчёта' },
  { id: 'time', name: 'Управление временем', description: 'Расход времени и цейтноты' },
  { id: 'kingSafety', name: 'Безопасность короля', description: 'Укрытие короля и рокировка' },
  { id: 'pawns', name: 'Пешечные структуры', description: 'Структура, проходные, слабости пешек' },
]

export type SkillConfidence = 'high' | 'medium' | 'low' | 'none'

/** Оценка одного навыка, полученная только из фактических результатов. */
export type SkillProfile = {
  id: SkillId
  name: string
  description: string
  /** Оценка 0..100. null — данных недостаточно. */
  score: number | null
  /** Уверенность 0..1. Отражает объём и надёжность источников. */
  confidence: number
  level: SkillConfidence
  /** Размер выборки — число учтённых наблюдений. */
  sampleSize: number
  /** Список подтверждающих источников с числами. */
  evidence: string[]
  /** Свежая оценка по последним наблюдениям (0..100 или null). */
  recent: number | null
  /** Изменение свежей оценки относительно общей (положительное = рост). */
  delta: number | null
  /** Рекомендуемые направления упражнений. */
  recommendations: string[]
}

export type SkillInput = {
  games: import('../core/types').Game[]
  reviews: import('../core/types').Review[]
  attempts: import('../core/types').Attempt[]
  openings: import('../core/types').OpeningProgress[]
  endgames: import('../core/types').EndgameResult[]
  exercises?: Exercise[]
}

// ---------------------------------------------------------------------------
// Классификация ошибок на основе MoveReview из разборов Stockfish.
// ---------------------------------------------------------------------------
export type ErrorCategory =
  | 'materialLoss' | 'missedThreat' | 'missedTactic' | 'development'
  | 'kingSafety' | 'badExchange' | 'opening' | 'endgame' | 'conversion'

export const ERROR_CATEGORIES: { id: ErrorCategory; name: string }[] = [
  { id: 'materialLoss', name: 'Потери материала' },
  { id: 'missedThreat', name: 'Незамеченные угрозы' },
  { id: 'missedTactic', name: 'Пропущенные комбинации' },
  { id: 'development', name: 'Ошибки развития' },
  { id: 'kingSafety', name: 'Безопасность короля' },
  { id: 'badExchange', name: 'Необоснованные размены' },
  { id: 'opening', name: 'Ошибки в дебюте' },
  { id: 'endgame', name: 'Ошибки в эндшпиле' },
  { id: 'conversion', name: 'Потеря выигрышной позиции' },
]

export type ClassifiedError = MoveReview & {
  gameId: string
  /** Первичная категория, подтверждённая структурным признаком. */
  category: ErrorCategory
  /** Дополнительные приблизительные интерпретации. */
  approximate: ErrorCategory[]
  /** Первичная категория подтверждена надёжным сигналом (фаза/мат/риск/взятие). */
  confirmed: boolean
  /** Дата партии-источника. */
  at: number
  /** Ссылка на партию для показа контекста. */
  gameLabel: string
}

// ---------------------------------------------------------------------------
// Упражнения из собственных партий.
// ---------------------------------------------------------------------------
export type ExerciseAttempt = {
  at: number
  success: boolean
  hinted: boolean
  /** Число попыток до успеха/сдачи. */
  attempts: number
  seconds: number
  /** Ходы, которые пользователь пробовал. */
  tried: string[]
}

export type Exercise = {
  id: string
  kind: 'error' | 'puzzle' | 'opening' | 'endgame'
  /** Исходная позиция (FEN перед ходом). */
  fen: string
  /** Сторона, за которую решается упражнение. */
  color: Color
  /** Основная линия решения (ход пользователя + ответы соперника). */
  moves: string[]
  /** Равноценные сильные первые ходы (если известны). */
  alternatives: string[]
  /** Источник позиции. */
  source: { kind: 'game' | 'puzzle' | 'opening' | 'endgame'; id: string; label: string }
  /** Категория ошибки (для собственных партий) или мотив. */
  category: string
  /** Связанный навык. */
  skill: SkillId
  /** Объяснение, что было не так и что нужно найти. */
  explanation: string
  created: number
  attempts: ExerciseAttempt[]
}

// ---------------------------------------------------------------------------
// Интервальное повторение (FSRS-5).
// ---------------------------------------------------------------------------
export type ReviewKind = 'error' | 'opening' | 'puzzle' | 'endgame'
export type ReviewGrade = 1 | 2 | 3 | 4

export type MemoryState = {
  difficulty: number
  stability: number
}

export type ReviewCard = {
  id: string
  kind: ReviewKind
  /** Ссылка на упражнение/задачу/дебют/эндшпиль. */
  refId: string
  label: string
  fen?: string
  state: MemoryState
  /** Метка времени следующего повторения. */
  due: number
  lastReview: number
  reps: number
  lapses: number
}

// ---------------------------------------------------------------------------
// Персональный план обучения.
// ---------------------------------------------------------------------------
export type PlanSegmentKind =
  | 'review' | 'errors' | 'tactics' | 'opening' | 'endgame' | 'weak' | 'practical'

export type PlanSegment = {
  kind: PlanSegmentKind
  title: string
  minutes: number
  /** Конкретные элементы для занятия (id упражнений/задач/линий). */
  items: string[]
  /** Пояснение, почему сегмент включён. */
  reason: string
}

export type StudyPlan = {
  id: string
  at: number
  minutes: number
  segments: PlanSegment[]
  /** Заполнен ли план данными или это прозрачный стартовый набор. */
  starter: boolean
}

// ---------------------------------------------------------------------------
// Пользовательские подборки задач и избранное.
// ---------------------------------------------------------------------------
export type PuzzleSet = {
  id: string
  name: string
  puzzleIds: string[]
  /** Специальная системная подборка «Избранное». */
  favorite?: boolean
  created: number
}

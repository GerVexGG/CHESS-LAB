import type { Color, Move } from 'chess.js'
import type { EngineLine } from '../core/types'

// ---------------------------------------------------------------------------
// Game Review 2.0 — типы расширенного разбора партии.
// Собственная методика CHESS LAB, не воспроизводит алгоритмы Chess.com.
// ---------------------------------------------------------------------------

/** Категории хода (собственная классификация, см. classify.ts). */
export type MoveCategory =
  | 'brilliant'   // Гениальный
  | 'great'       // Превосходный
  | 'best'        // Лучший
  | 'excellent'   // Отличный
  | 'good'        // Хороший
  | 'book'        // Теоретический
  | 'inaccuracy'  // Неточность
  | 'mistake'     // Ошибка
  | 'miss'        // Упущенная возможность
  | 'blunder'     // Зевок
  | 'forced'      // Вынужденный ход

export const CATEGORY_LABELS: Record<MoveCategory, string> = {
  brilliant: 'Гениальный', great: 'Превосходный', best: 'Лучший', excellent: 'Отличный',
  good: 'Хороший', book: 'Теоретический', inaccuracy: 'Неточность', mistake: 'Ошибка',
  miss: 'Упущенная возможность', blunder: 'Зевок', forced: 'Вынужденный ход',
}

export const CATEGORY_GLYPHS: Record<MoveCategory, string> = {
  brilliant: '!!', great: '!', best: '★', excellent: '☆', good: '', book: '📖',
  inaccuracy: '?!', mistake: '?', miss: '??', blunder: '??', forced: '·',
}

/** Вероятности победы/ничьей/поражения (приближение, см. wdl.ts). */
export type Wdl = { win: number; draw: number; loss: number }

/** Альтернативный ход (из MultiPV) с оценкой и потерей относительно лучшего. */
export type Alternative = {
  uci: string
  san: string
  score: number       // сантипешки с точки зрения белых
  loss: number        // потеря относительно лучшего хода
  wdl: Wdl            // вероятности после этого хода
  maiaRank?: number   // ранг в распределении Maia (если доступен)
}

/** Признак сложности/тактичности хода для объяснений. */
export type MoveTrait =
  | 'capture' | 'sacrifice' | 'check' | 'mate' | 'development' | 'castle'
  | 'promotion' | 'forced' | 'quiet'

/** Причина гениального хода (см. brilliant.ts). */
export type BrilliantReason =
  | 'sacrifice' | 'quiet' | 'tactical' | 'only-move' | 'hard-to-find'

/** Расширенная запись одного полухода. */
export type ReviewedMove = {
  ply: number
  fen: string                 // позиция перед ходом
  move: string                // сыгранный ход (UCI)
  san: string                 // сыгранный ход (SAN)
  color: Color
  phase: 'opening' | 'middle' | 'end'
  best: string                // лучший ход (UCI)
  bestSan: string
  loss: number                // потеря оценки с точки зрения ходившего (сп.)
  category: MoveCategory
  evalBefore: number          // оценка до хода (сп., точка зрения белых)
  evalAfter: number           // оценка после хода (сп., точка зрения белых)
  wdlBefore: Wdl              // вероятности до хода (точка зрения ходившего)
  wdlAfter: Wdl               // вероятности после хода
  resultChange: number        // изменение ожидаемого результата (0..1)
  alternatives: Alternative[] // MultiPV альтернативы (включая лучший)
  complexity: number          // 0..1, насколько трудно найти лучший ход
  maiaRank?: number           // ранг сыгранного хода по Maia (если доступен)
  traits: MoveTrait[]
  isBook: boolean
  isForced: boolean
  missedMate: boolean
  brilliant?: BrilliantReason[] // причины гениальности (если гениальный)
  depth: number               // глубина расчёта
  budgetMs: number            // бюджет времени на позицию
  engineName: string          // версия движка
  confidence: 'high' | 'medium' | 'low' // уверенность анализа
  note: string                // краткое объяснение
}

/** Результат полного разбора партии. */
export type GameReview = {
  id: string
  at: number
  depth: number
  preset: ReviewPreset
  engineName: string
  moves: ReviewedMove[]
  summary: ReviewSummary
  cancelled?: boolean
  progress?: { done: number; total: number }
}

/** Вычислительные пресеты разбора. */
export type ReviewPreset = 'fast' | 'standard' | 'deep' | 'maximum' | 'custom'

export type ReviewBudget = {
  depth: number
  timeMs: number
  multiPv: number
  threads: number
  hash: number
}

/** Сводка по партии. */
export type ReviewSummary = {
  // Точность (0..100), по сторонам и фазам.
  accuracy: { white: number | null; black: number | null }
  accuracyByPhase: {
    opening: { white: number | null; black: number | null }
    middle: { white: number | null; black: number | null }
    end: { white: number | null; black: number | null }
  }
  // Средняя потеря оценки и число критических ошибок.
  avgLoss: { white: number | null; black: number | null }
  blunders: { white: number; black: number }
  misses: { white: number; black: number }
  // Реализация преимущества и качество защиты (0..100).
  conversion: { white: number | null; black: number | null }
  defense: { white: number | null; black: number | null }
  // Категории ходов по сторонам.
  categories: { white: Partial<Record<MoveCategory, number>>; black: Partial<Record<MoveCategory, number>> }
  // Критические моменты.
  critical: CriticalMoment[]
}

/** Критический момент партии. */
export type CriticalKind =
  | 'worst-blunder' | 'best-move' | 'missed-win' | 'missed-draw' | 'lost-advantage'
  | 'regained-advantage' | 'opening-gap' | 'missed-tactic' | 'failed-conversion' | 'endgame-error'

export type CriticalMoment = {
  kind: CriticalKind
  ply: number
  color: Color
  title: string
  detail: string
  loss?: number
}

/** Настройки разбора (расширяет пресеты). */
export type ReviewSettings = ReviewBudget & { preset: ReviewPreset }

export const PHASE_LABELS = { opening: 'Дебют', middle: 'Миттельшпиль', end: 'Эндшпиль' } as const

export type EngineLineRef = EngineLine

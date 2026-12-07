import type { BrilliantReason, MoveCategory, Wdl } from './types'

// ---------------------------------------------------------------------------
// Классификация шахматных ходов. Собственная методика CHESS LAB.
//
// Не воспроизводит алгоритм Chess.com и не сводится к фиксированным порогам
// потери сантипешек: учитываются изменение ожидаемого результата (WDL),
// наличие альтернатив, сложность нахождения лучшего хода, тактическая
// обоснованность и принадлежность к дебютной теории.
//
// Пороги (потеря оценки с точки зрения ходившего):
//   best       = 0 сп.
//   excellent  < 15 сп.
//   good       < 50 сп.
//   inaccuracy < 100 сп.
//   mistake    < 200 сп.
//   blunder    >= 200 сп. либо падение ожидаемого результата >= 0.30
//   miss       пропущен форсированный мат либо потерянный перевес (win >= 0.5
//              и падение ожидаемого результата >= 0.15)
//   book       ход из дебютной теории (только при потере < 100 сп.)
//   forced     единственный разумный ход
//   great      сыгран лучший ход, который было трудно найти (complexity >= 0.7)
//   brilliant  отдельный механизм (см. brilliant.ts)
// ---------------------------------------------------------------------------

export type ClassifyInput = {
  loss: number                 // потеря оценки с точки зрения ходившего (сп.)
  wdlBefore: Wdl               // вероятности до хода (точка зрения ходившего)
  wdlAfter: Wdl                // вероятности после хода
  resultChange: number         // изменение ожидаемого результата (0..1)
  isBook: boolean
  isForced: boolean
  missedMate: boolean
  complexity: number           // 0..1, сложность нахождения лучшего хода
  brilliant?: BrilliantReason[] // причины гениальности (пусто — не гениальный)
}

export function classifyMove(input: ClassifyInput): MoveCategory {
  const { loss, wdlBefore, isBook, isForced, missedMate, resultChange, complexity, brilliant } = input
  if (brilliant && brilliant.length) return 'brilliant'
  if (isForced) return 'forced'
  if (isBook && loss < 100) return 'book'
  if (missedMate) return 'miss'
  if (wdlBefore.win >= 0.5 && resultChange >= 0.15) return 'miss'
  if (loss >= 200 || resultChange >= 0.3) return 'blunder'
  if (loss >= 100) return 'mistake'
  if (loss >= 50) return 'inaccuracy'
  if (loss >= 15) return 'good'
  if (loss >= 5) return 'excellent'
  return complexity >= 0.7 ? 'great' : 'best'
}

/** Символ (глиф) для компактного отображения категории. */
export function categoryGlyph(category: MoveCategory): string {
  switch (category) {
    case 'brilliant': return '!!'
    case 'great': return '!'
    case 'best': return ''
    case 'excellent': return ''
    case 'good': return ''
    case 'book': return '♟'
    case 'inaccuracy': return '?!'
    case 'mistake': return '?'
    case 'miss': return '??'
    case 'blunder': return '??'
    case 'forced': return '·'
  }
}

/** Положительная ли категория (сильный ход). */
export function isPositive(category: MoveCategory): boolean {
  return category === 'brilliant' || category === 'great' || category === 'best' ||
    category === 'excellent' || category === 'good' || category === 'book' || category === 'forced'
}

/** Серьёзная ли ошибка (требует внимания). */
export function isCritical(category: MoveCategory): boolean {
  return category === 'blunder' || category === 'miss' || category === 'mistake'
}

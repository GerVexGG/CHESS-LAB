import type { Alternative, BrilliantReason, MoveTrait } from './types'

// ---------------------------------------------------------------------------
// Обнаружение гениальных ходов. Консервативный механизм: гениальным
// считается только сильный, труднонаходимый ход с конкретным обоснованием.
//
// Гениальный ход НЕ отмечается за:
//   - очевидный вынужденный мат (низкая вероятность Maia не делает ход гениальным);
//   - обычный размен или отыгрыш фигуры;
//   - вынужденный (единственный) ответ;
//   - дебютную теорию.
// ---------------------------------------------------------------------------

export type BrilliantInput = {
  loss: number
  traits: MoveTrait[]
  complexity: number
  maiaRank?: number
  alternatives: Alternative[]
  evalBefore: number
  evalAfter: number
  isForced: boolean
  isBook: boolean
}

export function detectBrilliant(input: BrilliantInput): BrilliantReason[] {
  const { loss, traits, complexity, maiaRank, alternatives, evalBefore, evalAfter, isForced, isBook } = input

  // 1. Ход должен быть сильным (почти лучший).
  if (loss > 20) return []
  // 2. Ход должен быть труднонаходимым.
  if (complexity < 0.7) return []
  // 3. Не вынужденный и не теоретический.
  if (isForced || isBook) return []
  // 4. Ход не должен ухудшать позицию (сохранение или рост преимущества).
  if (evalAfter < evalBefore - 25) return []

  const reasons: BrilliantReason[] = []
  if (traits.includes('sacrifice')) reasons.push('sacrifice')
  if (traits.includes('quiet')) reasons.push('quiet')
  if (traits.includes('check')) reasons.push('tactical')

  // Единственное сильное решение: остальные альтернативы явно хуже.
  const strongAlternatives = alternatives.filter(alt => alt.loss <= 80).length
  if (strongAlternatives <= 1) reasons.push('only-move')

  // Труднонаходимый для человека: Maia ставит ход не в число первых.
  if (maiaRank != null && maiaRank >= 3) reasons.push('hard-to-find')
  else if (complexity >= 0.85) reasons.push('hard-to-find')

  // Требуется конкретное обоснование.
  const justified = reasons.includes('sacrifice') || reasons.includes('only-move') ||
    (reasons.includes('tactical') && reasons.includes('hard-to-find')) ||
    (reasons.includes('quiet') && reasons.includes('hard-to-find') && strongAlternatives <= 1)

  return justified ? reasons : []
}

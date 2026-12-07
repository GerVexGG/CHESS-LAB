import type { Wdl } from './types'

// ---------------------------------------------------------------------------
// Оценка вероятностей победы/ничьей/поражения по оценке в сантипешках.
//
// Это ПРИБЛИЖЕНИЕ CHESS LAB, а не нативные WDL-оценки Stockfish. Оно нужно
// только для классификации ходов и построения графиков. Матовые оценки
// обрабатываются отдельно и не превращаются в произвольные числа.
//
// Модель:
//   expectedScore(cp) = 1 / (1 + 10^(-cp / 400))   — логистическая функция,
//     аналогичная ожидаемому результату по формуле Elo.
//   draw(cp) = DRAW_PEAK * exp(-(cp / DRAW_SCALE)^2) — доля ничьих максимальна
//     при равенстве и убывает с ростом перевеса (гауссов колокол).
//   win = expectedScore * (1 - draw), loss = (1 - expectedScore) * (1 - draw).
// Сумма win + draw + loss всегда равна 1.
// ---------------------------------------------------------------------------

export const DRAW_PEAK = 0.36
export const DRAW_SCALE = 260

export function expectedScore(cp: number): number {
  return 1 / (1 + Math.pow(10, -cp / 400))
}

export function wdlFromCp(cp: number): Wdl {
  const score = expectedScore(cp)
  const draw = DRAW_PEAK * Math.exp(-(cp * cp) / (2 * DRAW_SCALE * DRAW_SCALE))
  const win = score * (1 - draw)
  const loss = (1 - score) * (1 - draw)
  return { win, draw, loss }
}

/** Ожидаемый результат стороны (win + 0.5 * draw), 0..1. */
export function expectedResult(wdl: Wdl): number {
  return wdl.win + 0.5 * wdl.draw
}

/** WDL с точки зрения конкретной стороны. */
export function wdlFor(color: 'w' | 'b', wdlWhite: Wdl): Wdl {
  return color === 'w' ? wdlWhite : { win: wdlWhite.loss, draw: wdlWhite.draw, loss: wdlWhite.win }
}

/** WDL для мата: победа или поражение. mate > 0 — мат в пользу ходившего. */
export function wdlForMate(mate: number | null, mover: 'w' | 'b'): Wdl | null {
  if (mate === null) return null
  const winForMover = mate > 0
  return winForMover ? { win: 1, draw: 0, loss: 0 } : { win: 0, draw: 0, loss: 1 }
}

import type { Color } from 'chess.js'
import type { CriticalMoment, ReviewedMove } from './types'

// ---------------------------------------------------------------------------
// Критические моменты партии. Показываются только события, подтверждённые
// анализом. Каждый момент ссылается на конкретный полуход.
// ---------------------------------------------------------------------------

const WINNING_CP = 200 // порог явного преимущества (с точки зрения белых)

export function criticalMoments(moves: ReviewedMove[]): CriticalMoment[] {
  const moments: CriticalMoment[] = []

  const withLoss = (moves ?? []).filter(move => move.loss >= 50)

  // Самая серьёзная ошибка.
  const worst = [...withLoss].sort((a, b) => b.loss - a.loss)[0]
  if (worst && worst.loss >= 100) {
    moments.push({ kind: 'worst-blunder', ply: worst.ply, color: worst.color, loss: worst.loss,
      title: 'Самая серьёзная ошибка', detail: `${worst.san} — потеря ${worst.loss} сп. ${worst.note}` })
  }

  // Лучший ход пользователя (гениальный или превосходный).
  const best = moves.find(move => move.category === 'brilliant') ??
    moves.filter(move => move.category === 'great').sort((a, b) => b.complexity - a.complexity)[0]
  if (best) {
    moments.push({ kind: 'best-move', ply: best.ply, color: best.color,
      title: best.category === 'brilliant' ? 'Гениальный ход' : 'Превосходный ход',
      detail: `${best.san} — ${best.note}` })
  }

  // Упущенная победа и упущенная ничья.
  for (const move of withLoss) {
    if (move.wdlBefore.win >= 0.5 && move.wdlAfter.win < 0.5 && move.wdlAfter.loss < 0.6) {
      moments.push({ kind: 'missed-win', ply: move.ply, color: move.color, loss: move.loss,
        title: 'Упущенная победа', detail: `${move.san}: выигранная позиция стала невыигранной (потеря ${move.loss} сп.).` })
      break
    }
  }
  for (const move of withLoss) {
    if (move.wdlBefore.loss >= 0.5 && move.wdlBefore.win < 0.4 && move.wdlAfter.loss >= 0.7) {
      moments.push({ kind: 'missed-draw', ply: move.ply, color: move.color, loss: move.loss,
        title: 'Упущенная ничья', detail: `${move.san}: из худшей позиции упущена ничья (потеря ${move.loss} сп.).` })
      break
    }
  }

  // Потеря и возвращение преимущества (по кривой оценки белых).
  const curve = moves.map(move => ({ ply: move.ply, cp: move.evalAfter, color: move.color }))
  for (let i = 1; i < curve.length; i++) {
    const prev = curve[i - 1]
    const curr = curve[i]
    if (prev.cp >= WINNING_CP && curr.cp < WINNING_CP && curr.cp > -WINNING_CP) {
      moments.push({ kind: 'lost-advantage', ply: curr.ply, color: curr.color,
        title: 'Потеря преимущества', detail: `Оценка белых упала с ${prev.cp} до ${curr.cp} сп.` })
      break
    }
  }
  for (let i = 1; i < curve.length; i++) {
    const prev = curve[i - 1]
    const curr = curve[i]
    if (prev.cp <= -WINNING_CP && curr.cp > -WINNING_CP && curr.cp < WINNING_CP) {
      moments.push({ kind: 'regained-advantage', ply: curr.ply, color: curr.color,
        title: 'Возвращение в борьбу', detail: `Оценка белых поднялась с ${prev.cp} до ${curr.cp} сп.` })
      break
    }
  }

  // Дебютный пробел.
  const openingGap = withLoss.find(move => move.phase === 'opening' && move.loss >= 100)
  if (openingGap) {
    moments.push({ kind: 'opening-gap', ply: openingGap.ply, color: openingGap.color, loss: openingGap.loss,
      title: 'Дебютный пробел', detail: `${openingGap.san} — потеря ${openingGap.loss} сп. в дебюте.` })
  }

  // Незамеченная комбинация (пропущенный мат или тактика).
  const missedTactic = moves.find(move => move.missedMate || move.category === 'miss')
  if (missedTactic) {
    moments.push({ kind: 'missed-tactic', ply: missedTactic.ply, color: missedTactic.color,
      title: 'Незамеченная комбинация', detail: `${missedTactic.san} — ${missedTactic.note}` })
  }

  // Ошибка реализации (эндшпиль, потерянный перевес).
  const failedConversion = withLoss.find(move => move.phase === 'end' && move.wdlBefore.win >= 0.5 && move.loss >= 100)
  if (failedConversion) {
    moments.push({ kind: 'failed-conversion', ply: failedConversion.ply, color: failedConversion.color, loss: failedConversion.loss,
      title: 'Ошибка реализации', detail: `${failedConversion.san} — в эндшпиле потерян перевес (${failedConversion.loss} сп.).` })
  }

  // Ошибка в эндшпиле.
  const endgameError = withLoss.find(move => move.phase === 'end' && move.loss >= 100)
  if (endgameError && endgameError !== failedConversion) {
    moments.push({ kind: 'endgame-error', ply: endgameError.ply, color: endgameError.color, loss: endgameError.loss,
      title: 'Ошибка в эндшпиле', detail: `${endgameError.san} — потеря ${endgameError.loss} сп.` })
  }

  return moments.sort((a, b) => a.ply - b.ply)
}

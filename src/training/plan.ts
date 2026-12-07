import type { Opening, Puzzle } from '../core/types'
import type { ClassifiedError } from './types'
import type { PlanSegment, StudyPlan } from './types'
import type { ReviewCard } from './types'
import type { SkillProfile } from './types'

// ---------------------------------------------------------------------------
// Персональный план обучения от 5 до 60 минут.
//
// План адаптируется под фактические результаты: доля каждого сегмента зависит
// от числа карточек к повторению, слабых навыков и доступных материалов.
// При недостатке данных формируется прозрачный стартовый план (starter = true).
// ---------------------------------------------------------------------------

export const MIN_PLAN_MINUTES = 5
export const MAX_PLAN_MINUTES = 60

export interface PlanContext {
  skills: SkillProfile[]
  cards: ReviewCard[]
  errors: ClassifiedError[]
  puzzles: Puzzle[]
  openings: Opening[]
  repertoireIds: Set<string>
  now: number
}

/** Карточки, подлежащие повторению сейчас. */
export function dueCards(cards: ReviewCard[], now = Date.now()) {
  return cards.filter(card => card.due <= now)
}

const clampMinutes = (minutes: number) => Math.min(MAX_PLAN_MINUTES, Math.max(MIN_PLAN_MINUTES, Math.round(minutes)))

/**
 * Генерирует план. Если реальных данных нет, возвращает прозрачный стартовый
 * план с базовым набором разделов.
 */
export function generatePlan(minutes: number, context: PlanContext): StudyPlan {
  const target = clampMinutes(minutes)
  const due = dueCards(context.cards, context.now)
  const segments: PlanSegment[] = []

  const rated = context.skills.filter(skill => skill.score != null && (skill.level === 'medium' || skill.level === 'high'))
  const weakest = [...rated].sort((a, b) => a.score! - b.score!).slice(0, 3)

  const starter = !due.length && !rated.length && !context.errors.length

  if (starter) {
    // Прозрачный стартовый план для новичка без накопленных данных.
    const steps = [
      { kind: 'tactics' as const, title: 'Тактические задачи', minutes: 0.4, items: [], reason: 'Базовый раздел для начала: точность комбинаций.' },
      { kind: 'opening' as const, title: 'Изучение дебюта', minutes: 0.3, items: [], reason: 'Познакомьтесь с линиями локального каталога.' },
      { kind: 'endgame' as const, title: 'Эндшпильная техника', minutes: 0.3, items: [], reason: 'Мат ферзём и ладьёй — основа техники.' },
    ]
    let remaining = target
    for (const step of steps) {
      const alloc = Math.max(1, Math.round(target * step.minutes))
      const take = Math.min(alloc, remaining)
      if (take <= 0) continue
      segments.push({ kind: step.kind, title: step.title, minutes: take, items: [], reason: step.reason })
      remaining -= take
    }
    if (remaining > 0) {
      segments.push({ kind: 'practical', title: 'Практическая партия', minutes: remaining, items: [], reason: 'Закрепите изученное в игре против движка.' })
    }
    return { id: crypto.randomUUID(), at: context.now, minutes: target, segments, starter: true }
  }

  // Доли сегментов в зависимости от доступного материала.
  const reviewCount = due.length
  const errorCount = context.errors.length
  const weakCount = weakest.length

  const weights: [PlanSegment['kind'], number][] = [
    ['review', reviewCount > 0 ? 0.35 : 0],
    ['weak', weakCount > 0 ? 0.25 : 0],
    ['errors', errorCount > 0 ? 0.25 : 0],
    ['tactics', context.puzzles.length > 0 ? 0.2 : 0],
    ['opening', context.repertoireIds.size > 0 ? 0.15 : 0],
    ['endgame', 0.05],
  ]
  const totalWeight = weights.reduce((sum, [, w]) => sum + w, 0)

  let remaining = target
  for (const [kind, weight] of weights) {
    if (weight <= 0) continue
    const alloc = Math.max(1, Math.round(target * (weight / totalWeight)))
    const take = Math.min(alloc, remaining)
    if (take <= 0) continue
    const segment = buildSegment(kind, take, context, weakest)
    segments.push(segment)
    remaining -= take
  }
  if (remaining > 0) {
    segments.push({ kind: 'practical', title: 'Практическая позиция', minutes: remaining, items: [], reason: 'Дополнительная практика.' })
  }

  return { id: crypto.randomUUID(), at: context.now, minutes: target, segments, starter: false }
}

function buildSegment(kind: PlanSegment['kind'], minutes: number, context: PlanContext, weakest: SkillProfile[]): PlanSegment {
  switch (kind) {
    case 'review': {
      const due = dueCards(context.cards, context.now)
      return { kind, title: 'Повторение карточек', minutes, items: due.slice(0, 12).map(card => card.refId), reason: `К повторению ${due.length} карточек.` }
    }
    case 'errors':
      return { kind, title: 'Разбор собственных ошибок', minutes, items: [],
        reason: 'Существенных отклонений от оценки движка в ваших разборах: ' + context.errors.length + '.' }
    case 'weak': {
      const names = weakest.map(skill => skill.name.toLowerCase()).join(', ')
      const items = weakest.map(skill => skill.id)
      return { kind, title: 'Слабые навыки', minutes, items, reason: `Тренировка слабых навыков: ${names}.` }
    }
    case 'tactics':
      return { kind, title: 'Тактика', minutes, items: [], reason: 'Точность комбинаций по локальной базе задач.' }
    case 'opening':
      return { kind, title: 'Дебютная практика', minutes, items: [], reason: 'Повторение линий репертуара по памяти.' }
    case 'endgame':
      return { kind, title: 'Эндшпиль', minutes, items: [], reason: 'Техника окончаний.' }
    default:
      return { kind, title: 'Практика', minutes, items: [], reason: 'Практическая позиция.' }
  }
}

/** Отбирает карточки для повторения с учётом срочности. */
export function orderCardsForReview(cards: ReviewCard[], now = Date.now()) {
  return [...cards].filter(card => card.due <= now).sort((a, b) => a.due - b.due)
}

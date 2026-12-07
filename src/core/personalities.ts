import { Chess, type Square } from 'chess.js'
import { opposite, play, values } from './chess'
import { inspectPosition } from './position-report'
import type { EngineEntry } from './types'

export const personalityAxes = {
  aggression: 'Агрессивность', sacrifice: 'Жертвы', risk: 'Риск', tactics: 'Тактика', position: 'Позиционная игра',
  exchange: 'Размены', safety: 'Безопасность короля', novelty: 'Необычность', human: 'Человекоподобность',
  openness: 'Открытая или закрытая позиция', material: 'Материальные предпочтения', endgame: 'Стремление к эндшпилю',
  complexity: 'Практические сложности', restriction: 'Ограничение фигур соперника', forcing: 'Форсированные продолжения',
} as const
export type PersonalityWeights = Partial<Record<keyof typeof personalityAxes, number>>
export type CustomPersonality = { id: string; name: string; weights: PersonalityWeights }
type Definition = { criteria: string; weights: PersonalityWeights; budget?: number }

export const personalities: Record<string, Definition> = {
  'Агрессор': { criteria: 'Давление на короля, активизация фигур и открытие линий.', weights: { aggression: 90, openness: 52, position: 25, restriction: 22, safety: -15 } },
  'Гамбист': { criteria: 'Допускает материальную уступку ради активности и открытых линий.', weights: { sacrifice: 100, material: -65, openness: 75, aggression: 44, risk: 58 }, budget: 145 },
  'Тактик': { criteria: 'Ищет несколько целей, вилки и выгодные форсированные ответы.', weights: { tactics: 100, forcing: 52, aggression: 25, position: -14 } },
  'Стратег': { criteria: 'Улучшает фигуры, занимает центр и избегает ненужного упрощения.', weights: { position: 100, restriction: 38, exchange: -35, forcing: -30, safety: 18 } },
  'Защитник': { criteria: 'Снимает угрозы королю, защищает фигуры и допускает размен.', weights: { safety: 100, material: 38, exchange: 34, aggression: -40 }, budget: 85 },
  'Контратакующий': { criteria: 'Отвечает на давление двойными угрозами и активным контрударом.', weights: { tactics: 65, aggression: 42, safety: 42, complexity: 55, forcing: 25 } },
  'Хаос': { criteria: 'Предпочитает сложные и редкие линии в пределах бюджета потери.', weights: { novelty: 90, complexity: 90, risk: 47, exchange: -50 }, budget: 120 },
  'Крепость': { criteria: 'Сохраняет укрытие короля и предпочитает закрытую структуру.', weights: { safety: 95, openness: -100, exchange: 40, complexity: -45, restriction: 28 }, budget: 70 },
  'Охотник на короля': { criteria: 'Наращивает давление на соседние с королём поля и выбирает атаки с темпом.', weights: { aggression: 100, forcing: 80, tactics: 35, endgame: -85, sacrifice: 36 } },
  'Перфекционист': { criteria: 'Держит узкий допуск к лучшей оценке и предпочитает надёжные позиции.', weights: { safety: 30, material: 22, risk: -82, novelty: -38 }, budget: 24 },
  'Ловушечник': { criteria: 'Ценит позиции, где естественный ответ соперника ведёт к конкретной потере.', weights: { tactics: 62, complexity: 85, novelty: 38, forcing: -17, sacrifice: 36 } },
  'Эндшпилист': { criteria: 'Охотно разменивает тяжёлые фигуры и продвигает проходные.', weights: { endgame: 100, exchange: 95, position: 20, forcing: -35 } },
  'Материалист': { criteria: 'Предпочитает удержать материал и подобрать защищённое взятие.', weights: { material: 100, sacrifice: -92, safety: 25, tactics: 22 }, budget: 80 },
  'Человекоподобный': { criteria: 'Использует порядок и вероятности Maia, сохраняя объективный предел потери.', weights: { human: 100, position: 18, novelty: -18, risk: 12 } },
  'Теоретик': { criteria: 'Выбирает известное дебютное продолжение и естественное развитие.', weights: { novelty: -95, human: 45, position: 65, sacrifice: -32 }, budget: 65 },
  'Экспериментатор': { criteria: 'Пробует редкие легальные решения и разные структуры.', weights: { novelty: 100, openness: 45, complexity: 42, position: -10, restriction: -40 }, budget: 115 },
  'Универсал': { criteria: 'Соотносит активность, безопасность и материал со стадией партии.', weights: { position: 25, safety: 25, material: 23, tactics: 23, endgame: 18 }, budget: 85 },
  'Провокатор': { criteria: 'Оставляет сопернику широкий выбор ответов при сохранении контригры.', weights: { complexity: 100, forcing: -72, sacrifice: 45, novelty: 52, safety: 12 } },
  'Душитель': { criteria: 'Сокращает подвижность соперника и закрепляет пространственный перевес.', weights: { restriction: 100, position: 75, exchange: -35, openness: -42, complexity: -42 } },
  'Выживальщик': { criteria: 'Сохраняет безопасность и контршансы, в худшей позиции ищет практические ресурсы.', weights: { safety: 88, complexity: 80, novelty: 26, material: 20, exchange: -15 }, budget: 95 },
  'Палач': { criteria: 'При перевесе форсирует реализацию, упрощает в выигранное окончание.', weights: { forcing: 85, material: 52, tactics: 38, endgame: 42, risk: -30 }, budget: 55 },
  'Математик': { criteria: 'Отдаёт приоритет точным форсированным линиям и низкой потере оценки.', weights: { forcing: 100, tactics: 43, novelty: -60, risk: -60, complexity: -65 }, budget: 45 },
}

export function personality(profile: string, custom?: PersonalityWeights): Definition | undefined {
  return custom ? { weights: custom, criteria: 'Пользовательские критерии отбора.' } :
    personalities[profile === 'Позиционный игрок' ? 'Стратег' : profile === 'Универсальный игрок' ? 'Универсал' : profile]
}

export function characterSupport(entry?: EngineEntry, external = false, profile?: string, custom = false) {
  if (!entry || entry.disabled || entry.diagnostic?.error) return 'Движок недоступен'
  const options = entry?.diagnostic?.identity?.options.map(option => option.name) ?? entry?.protocolOptions ?? []
  if (entry.id === 'rodent' && options.some(name => /^PersonalityFile$/i.test(name)) &&
      (!profile || !custom && profile in rodentPersonalities)) return 'Нативные профили Rodent и анализ кандидатов'
  if (entry?.adapter === 'maia3' || entry?.adapter === 'maia') return 'Частично · политика Maia и внешний анализ'
  if (entry?.id === 'stockfish' || options.some(name => /^multipv$/i.test(name))) return 'Кандидаты MultiPV'
  return external ? 'Внешний анализ · гибридный выбор' : 'Характер недоступен без внешнего анализа'
}

export const rodentPersonalities: Record<string,string> = {
  'Агрессор': 'hector', 'Гамбист': 'tal_hybrid', 'Тактик': 'tal_nnue', 'Стратег': 'nimzoid',
  'Хаос': 'chaotic', 'Материалист': 'ampere', 'Универсал': 'rodent',
}

const clamp = (x: number) => Math.max(-1, Math.min(1, x))
export function personalityFeatures(board: Chess, uci: string, context: { index: number; probability?: number; principal?: string[]; visits?: number }) {
  const child = new Chess(board.fen())
  const move = play(child, uci)
  if (!move) return
  const side = move.color, other = opposite(side)
  const before = inspectPosition(board), after = inspectPosition(child)
  const own = side === 'w' ? after.white : after.black
  const old = side === 'w' ? before.white : before.black
  const enemy = side === 'w' ? after.black : after.white
  const oldEnemy = side === 'w' ? before.black : before.white
  const replies = child.moves({ verbose: true })
  const takes = replies.filter(reply => reply.captured)
  const attacked = takes.some(reply => reply.to === move.to)
  const recapture = Number(attacked && !!move.captured)
  const value = move.captured ? values[move.captured] : 0
  const exposed = attacked ? Math.max(0, values[move.piece] - value) : 0
  const center = own.centerControl.length - old.centerControl.length
  const activity = own.active.length - old.active.length
  const pressure = enemy.pressure.length - oldEnemy.pressure.length
  const threats = enemy.attacked.filter(piece => child.attackers(piece.square, side).includes(move.to as Square)).length
  const shield = old.pressure.length - own.pressure.length + (own.shelter - old.shelter) * .5
  const open = (position: Chess) => [...'abcdefgh'].filter(file => !position.findPiece({ type:'p', color:side }).some(at => at[0] === file) &&
    !position.findPiece({ type:'p', color:other }).some(at => at[0] === file)).length
  const opponentTurn = new Chess(board.fen().split(' ').map((field, i) => i === 1 ? other : i === 3 ? '-' : field).join(' '))
  const mobility = opponentTurn.moves().length
  const principal = new Chess(child.fen())
  let forcing = Number(child.inCheck())
  let exchanges = recapture + Number(Boolean(move.captured))
  for (const next of context.principal?.slice(1, 5) ?? []) {
    const step = play(principal, next)
    if (!step) break
    forcing += Number(principal.inCheck()) * .24
    exchanges += Number(Boolean(step.captured)) * .3
  }
  const development = ['b','n'].includes(move.piece) && move.from[1] === (side === 'w' ? '1' : '8')
  return {
    aggression: clamp((pressure * 2 + threats + activity + Number(child.inCheck())) / 5),
    sacrifice: clamp(exposed / 4 * (pressure > 0 || threats || activity ? 1 : .2)),
    risk: clamp((exposed + (own.hanging.length - old.hanging.length) * 2 - shield) / 5),
    tactics: clamp((threats * .6 + forcing + Number(value > 0 && value >= values[move.piece])) / 2.2),
    position: clamp((center + activity * 1.5 + Number(development) + old.isolated.length - own.isolated.length) / 4),
    exchange: clamp(exchanges / 2.4),
    safety: clamp((shield * 2 + old.hanging.length - own.hanging.length) / 5),
    novelty: clamp(((context.probability == null ? context.index / 5 : 1 - Math.min(1, context.probability * 3)) - .35) - (context.visits ?? 0) * .08),
    human: context.probability == null
      ? clamp((Number(development) + Number(move.isKingsideCastle() || move.isQueensideCastle()) + Number(value > 0 && !exposed) - exposed - Math.max(0, -shield)) / 3)
      : clamp(Math.sqrt(context.probability) * 1.7 - .25),
    openness: clamp((open(child) - open(board)) * .7 + Number(move.piece === 'p' && 'de'.includes(move.from[0])) * .34 - Number(move.piece === 'p' && replies.length < mobility) * .18),
    material: clamp((value - exposed * .75) / 4),
    endgame: clamp((value && move.captured !== 'p' ? value / 7 : 0) + exchanges * .22 + (own.passed.length - old.passed.length) * .26),
    complexity: clamp((Math.min(10, takes.length) + replies.length / 8 + threats - forcing * 2 - 3.5) / 6),
    restriction: clamp((mobility - replies.length) / 15 + (oldEnemy.centerControl.length - enemy.centerControl.length) / 4),
    forcing: clamp(forcing * .65 + (replies.length <= 3 ? .68 : replies.length <= 10 ? .16 : 0)),
  } satisfies Record<keyof typeof personalityAxes, number>
}

export function characterFit(config: { profile: string; personality?: PersonalityWeights }, features: ReturnType<typeof personalityFeatures>) {
  if (!features) return 0
  const weights = personality(config.profile, config.personality)?.weights
  return Object.entries(weights ?? {}).reduce((sum, [key, value]) => sum + value * features[key as keyof typeof features], 0) * .63
}

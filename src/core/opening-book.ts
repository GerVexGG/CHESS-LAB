import { Chess } from 'chess.js'
import { fenKey, play, START } from './chess'
import { openingCategories, openingName, loadOpenings } from './study'
import type { BookVisit, GameConfig, Opening } from './types'
import type { RepertoireRule } from './opponent-types'

export const repertoireModes = [
  ['any', 'Стандартный выбор движка'], ['family', 'Выбранный дебют'], ['line', 'Выбранный вариант'],
  ['random', 'Случайный дебют'], ['aggressive', 'Агрессивные дебюты'], ['positional', 'Позиционные дебюты'],
  ['gambits', 'Гамбиты'], ['unusual', 'Необычные дебюты'], ['personal', 'Свой репертуар'],
  ['anti', 'Антиповтор'], ['adaptive', 'Адаптивный репертуар'],
  ['surprise', 'Удиви меня'], ['weighted', 'Выбранные линии'], ['archive', 'Книга из партий'],
] as const

type Edge = { move: string; opening: Opening; at: number }
const standard = 'standard'
export const positionKey = (board: Chess) => standard + '|' + fenKey(board.fen())
const familyName = (opening: Opening) => opening.name.split(':')[0]
const indexed = new WeakMap<Opening[], Promise<OpeningBook>>()
const normal = new Map([['italian', 'Italian Game'], ['queen', 'Queen\'s Gambit'], ['sicilian', 'Sicilian Defense']])

export class OpeningBook {
  private readonly byPosition = new Map<string, Edge[]>()
  readonly byId = new Map<string, Opening>()

  add(opening: Opening) {
    const board = new Chess(START)
    const pending = []
    for (const [at, move] of opening.moves.entries()) {
      const position = positionKey(board)
      if (!play(board, move)) return false
      pending.push({ position, move, opening, at })
    }
    if (!pending.length) return false
    this.byId.set(opening.id, opening)
    for (const { position, ...edge } of pending) {
      const edges = this.byPosition.get(position)
      if (edges) edges.push(edge)
      else this.byPosition.set(position, [edge])
    }
    return true
  }

  options(board: Chess, history: string[], config: GameConfig, personal: ReadonlySet<string>, visits?: BookVisit, rule?: RepertoireRule) {
    const selected = config.openingId ? this.byId.get(config.openingId) : undefined
    const mode = config.repertoire
    const active = mode !== 'any'
    const exact = mode === 'line'
    const family = mode === 'family' && selected ? familyName(selected) : normal.get(mode)
    if (!active || !family && (exact || mode === 'family') && !selected) return []
    const legal = new Set(board.moves({ verbose: true }).map(move => move.lan))
    const choices = new Map<string, { uci: string; weight: number; name: string; exact: boolean; visitCount: number }>()
    for (const edge of this.byPosition.get(positionKey(board)) ?? []) {
      if (!legal.has(edge.move) || exact && edge.opening.id !== selected?.id || family && familyName(edge.opening) !== family) continue
      if (mode === 'personal' && !personal.has(edge.opening.id)) continue
      const explicit = rule?.weights[edge.opening.id]
      if (explicit === 0 || mode === 'weighted' && !explicit) continue
      if (mode === 'unusual' && !/^(Grob|Bird|Polish|Ware|Nimzowitsch|Owen)/i.test(edge.opening.name)) continue
      const style = mode === 'aggressive' ? 'Агрессивные' : mode === 'positional' ? 'Позиционные' : mode === 'gambits' ? 'Гамбитные' : ''
      const categories = style || mode === 'adaptive' ? openingCategories(edge.opening) : []
      if (style && !categories.includes(style)) continue
      const known = choices.get(edge.move)
      const weight = explicit ?? 1
      const sameOrder = edge.at === history.length && history.every((move, i) => move === edge.opening.moves[i])
      if (known) {
        known.weight += weight
        known.exact ||= sameOrder
      } else {
        const compatibleStyle = mode === 'adaptive' && categories.includes(config.style.aggression > 63 ? 'Агрессивные' : 'Позиционные')
        choices.set(edge.move, { uci: edge.move, weight: weight * (compatibleStyle ? 3 : 1), name: openingName(edge.opening), exact: sameOrder,
          visitCount: visits?.moves[edge.move] ?? 0 })
      }
    }
    return [...choices.values()]
  }
}

export async function getOpeningBook(custom: Opening[]) {
  const original = await loadOpenings()
  let promise = indexed.get(original)
  if (!promise) {
    promise = (async () => {
      const book = new OpeningBook()
      for (const [i, row] of original.entries()) {
        book.add(row)
        if (i % 48 === 47) await new Promise(resolve => setTimeout(resolve, 0))
      }
      return book
    })()
    indexed.set(original, promise)
  }
  const main = await promise
  if (!custom.length) return [main] as const
  const own = new OpeningBook()
  custom.forEach(row => own.add(row))
  return [main, own] as const
}

export function weightedChoice<T>(rows: T[], weight: (row: T) => number, random = Math.random): T | undefined {
  const weights = rows.map(row => Math.max(0, weight(row)))
  let ticket = random() * weights.reduce((a, b) => a + b, 0)
  return rows.find((_, i) => (ticket -= weights[i]) < 0) ?? rows.at(-1)
}

export function chooseBookMove<T extends { weight: number; visitCount: number }>(rows: T[], uniform: boolean, avoidRepeats: boolean, random = Math.random) {
  return weightedChoice(rows, row => (uniform ? 1 : Math.sqrt(row.weight)) / (avoidRepeats ? (1 + row.visitCount) ** 2 : 1), random)
}

export function chooseRareBookMove<T extends { weight: number; visitCount: number }>(rows: T[], random = Math.random) {
  return weightedChoice(rows, row => 1 / (Math.sqrt(Math.max(1, row.weight)) * (1 + row.visitCount) ** 2), random)
}

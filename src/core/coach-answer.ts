import { Chess } from 'chess.js'
import { checkedLine } from './chess-facts'
import type { CoachAnswer, CoachMode, FactPacket } from './coach-types'

const stringList = (raw: unknown, limit: number) => Array.isArray(raw) ?
  [...new Set(raw.filter((row): row is string => typeof row === 'string' && row.length <= 170))].slice(0, limit) : []
const coord = /^[a-h][1-8]$/
const arbitraryNotation = /\b(?:[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?|[A-E]\d\d|O-O(?:-O)?|мат в \d+|\d+(?:[.,]\d+)?\s*(?:пеш|сп\.|%))\b/gi

export const answerFormat = {
  type: 'object', additionalProperties: false,
  properties: { explanation: { type: 'string' }, factIds: { type: 'array', items: { type: 'string' } },
    moves: { type: 'array', items: { type: 'string' } }, squares: { type: 'array', items: { type: 'string' } },
    figures: { type: 'array', items: { type: 'string' } }, arrows: { type: 'array', items: { type: 'string' } },
    warnings: { type: 'array', items: { type: 'string' } }, training: { type: 'array', items: { type: 'string' } },
    followUps: { type: 'array', items: { type: 'string' } } },
  required: ['explanation', 'factIds', 'moves', 'squares'],
}

function explanationValues(packet: FactPacket) {
  const fields = new Set(packet.facts.flatMap(fact => fact.squares ?? []))
  const text = [...packet.facts.map(fact => fact.statement), ...packet.candidates.flatMap(row => row.san)].join(' ')
  return { fields, allowed: new Set((text.match(arbitraryNotation) ?? []).map(word => word.toLowerCase())) }
}

export function validateCoach(raw: unknown, packet: FactPacket): { answer?: CoachAnswer; errors: string[] } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { errors: ['Формат ответа'] }
  const value = raw as Record<string, unknown>
  const errors: string[] = []
  const facts = new Map(packet.facts.map(row => [row.id, row]))
  const candidates = new Map(packet.candidates.map(row => [row.id, row]))
  const ids = stringList(value.factIds, 10)
  const moveIds = stringList(value.moves, 5)
  const selected = ids.flatMap(id => facts.has(id) ? [facts.get(id)!] : [])
  const lines = packet.hidden ? [] : moveIds.flatMap(id => {
    const row = candidates.get(id)
    return row && checkedLine(packet.fen, row.uci) ? [row] : []
  })
  if (selected.length !== ids.length || !selected.length) errors.push('Ссылки на факты')
  if (lines.length !== moveIds.length) errors.push('Варианты не подтверждены')
  const { fields, allowed } = explanationValues(packet)
  const board = new Chess(packet.fen)
  const keys = stringList(value.squares, 12)
  const squares = keys.filter(square => coord.test(square) && fields.has(square))
  const figures = stringList(value.figures, 10).filter(square => coord.test(square) && fields.has(square) && board.get(square as import('chess.js').Square))
  const arrows = stringList(value.arrows, 5).flatMap(uci => lines.some(line => line.uci[0] === uci) ?
    [[uci.slice(0, 2), uci.slice(2, 4)] as [string, string]] : [])
  if (squares.length !== keys.length || figures.length !== stringList(value.figures, 10).length ||
    arrows.length !== stringList(value.arrows, 5).length) errors.push('Недостоверная разметка доски')
  const explanation = typeof value.explanation === 'string' ? value.explanation.trim().slice(0, 1800) : ''
  const notation = explanation.match(arbitraryNotation) ?? []
  const numericScore = /(?:[+−-]\s*\d+[.,]\d+|\d+\s*%|ECO\s+[A-E]\d\d)/i.test(explanation)
  const suspiciousOpening = /(?:\b(?:defen[cs]e|opening|gambit)\b|(?:защита|гамбит|дебют)\s+[А-ЯЁA-Z])/u.test(explanation)
  const confirmedOpening = packet.facts.some(fact => fact.id === 'opening' && explanation.toLowerCase().includes(fact.statement.split(' · ')[0].toLowerCase()))
  if (!explanation || numericScore || notation.some(word => !allowed.has(word.toLowerCase())) || suspiciousOpening && !confirmedOpening ||
    packet.hidden && (notation.length > 0 || /решение\s*[:—-]/i.test(explanation))) errors.push('Неподтверждённая нотация, число или название в тексте')
  const commentItems = (raw: unknown) => stringList(raw, 3).filter(text => !text.match(arbitraryNotation) && !/\d+\s*%/.test(text))
  return { errors, answer: {
    explanation: errors.length ? '' : explanation, facts: selected, candidates: lines, squares, figures, arrows,
    warnings: [...packet.warnings, ...commentItems(value.warnings)], training: commentItems(value.training),
    followUps: commentItems(value.followUps), provider: 'model',
  } }
}

export function factsAnswer(packet: FactPacket, mode: CoachMode, warning?: string): CoachAnswer {
  const order = mode === 'opening' ? ['opening','opening-notes','opening-variants','opening-results','center-w','center-b'] :
    mode === 'review' ? ['game-result','opening','review-good','turn'] : ['turn','last','last-loss','material','pins','center-w','center-b']
  const leading = order.flatMap(id => packet.facts.filter(fact => fact.id === id))
  const additional = packet.facts.filter(fact => fact.id.startsWith('review-') || fact.id.startsWith('player-') || fact.id.startsWith('tool-'))
  const facts = [...new Set([...leading, ...additional])].slice(0, 12)
  if (!facts.length) facts.push(...packet.facts.slice(0, 6))
  const candidates = packet.hidden ? [] : packet.candidates.slice(0, mode === 'quick' ? 2 : 5)
  return { explanation: packet.hidden ? 'Начните с положения королей и контроля центра. Какой тип хода сейчас стоит проверить?' :
    'Проверьте факты и варианты для выбранной позиции.', facts, candidates, squares: facts.flatMap(row => row.squares ?? []).slice(0, 12),
    warnings: [...packet.warnings, ...(warning ? [warning] : [])], training: [],
    followUps: packet.hidden ? ['Подскажи направление поиска'] : ['Какие угрозы есть в позиции?', 'Сравни продолжения'], provider: 'facts' }
}

export function streamedExplanation(partial: string) {
  const match = /"explanation"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(partial)
  if (!match) return ''
  try { return JSON.parse('"' + match[1] + '"') as string }
  catch { return match[1].replace(/\\[nrt]/g, ' ') }
}

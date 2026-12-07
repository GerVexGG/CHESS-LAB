import { describe, expect, it } from 'vitest'
import { positionFacts, checkedLine, emptyContext, moveReferences } from './chess-facts'
import { validateCoach } from './coach-answer'
import { chooseCoach, smartAnswer } from './smart-coach'

describe('coach evidence', () => {
  it('checks the complete line against the exact snapshot', () => {
    const packet = positionFacts({ ...emptyContext, moves: ['e2e4', 'c7c5'], ply: 1 }, 'quick')
    expect(packet.turn).toBe('b')
    expect(checkedLine(packet.fen, ['c7c5', 'g1f3'])?.san).toEqual(['c5', 'Nf3'])
    expect(checkedLine(packet.fen, ['c7c5', 'g1f5'])).toBeUndefined()
    expect(moveReferences('Что меняется после c5?', packet.legal)).toEqual(['c7c5'])
  })

  it('rejects invented IDs, moves, scores and empty piece squares', () => {
    const packet = positionFacts(emptyContext, 'quick')
    const result = validateCoach({ explanation: 'Гипотеза +2.45', factIds: ['turn', 'invented'],
      moves: ['e2e9'], squares: ['z9'], figures: ['d4'], arrows: ['e2e4'] }, packet)
    expect(result.errors).toHaveLength(4)
    expect(result.answer?.explanation).toBe('')
    expect(result.answer?.candidates).toEqual([])
    expect(validateCoach({ explanation: 'Обратите внимание на развитие фигур.', factIds: ['turn'], moves: [], squares: [] }, packet).errors).toEqual([])
  })

  it('keeps training answers hidden and advances hints without a model', () => {
    const packet = positionFacts({ ...emptyContext, training: { label: 'Тактика', hidden: true, solution: ['e2e4'] } }, 'guided')
    const first = smartAnswer(packet, 'guided', 'Дай подсказку')
    const second = smartAnswer(packet, 'guided', 'Следующая подсказка', 1)
    expect(first.provider).toBe('smart')
    expect(first.explanation).not.toBe(second.explanation)
    expect(first.candidates).toHaveLength(0)
    expect(validateCoach({ explanation: 'Решение: e4', factIds: ['turn'], moves: [], squares: [] }, packet).errors).not.toHaveLength(0)
  })

  it('routes Hybrid by intent and respects the manual and automatic controls', () => {
    expect(chooseCoach('hybrid', true, 'quick', 'Какие есть угрозы?')).toBe('smart')
    expect(chooseCoach('hybrid', true, 'deep', 'Почему этот план работает?')).toBe('ai')
    expect(chooseCoach('hybrid', false, 'deep', 'Почему этот план работает?')).toBe('smart')
    expect(chooseCoach('smart', false, 'quick', 'Почему?', 'ai')).toBe('ai')
    expect(chooseCoach('off', true, 'quick', 'Что делать?')).toBe('off')
  })
})

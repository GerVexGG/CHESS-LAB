import { describe, expect, it } from 'vitest'
import { Chess } from 'chess.js'
import { wdlFromCp, expectedResult, expectedScore } from './wdl'
import { classifyMove } from './classify'
import { detectBrilliant } from './brilliant'
import { moveAccuracy, averageLoss, criticalCount } from './accuracy'
import { criticalMoments } from './critical'
import type { MoveCategory, ReviewedMove, Wdl } from './types'

const wdl = (win: number, draw: number, loss: number): Wdl => ({ win, draw, loss })

const base = (over: Partial<ReviewedMove> = {}): ReviewedMove => ({
  ply: 1, fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  move: 'e2e4', san: 'e4', color: 'w', phase: 'opening', best: 'e2e4', bestSan: 'e4',
  loss: 0, category: 'best', evalBefore: 30, evalAfter: 30, wdlBefore: wdl(0.55, 0.35, 0.1), wdlAfter: wdl(0.55, 0.35, 0.1),
  resultChange: 0, alternatives: [], complexity: 0, traits: [], isBook: false, isForced: false, missedMate: false,
  depth: 16, budgetMs: 480, engineName: 'Stockfish 19', confidence: 'medium', note: '',
  ...over,
})

describe('WDL-оценка', () => {
  it('даёт монотонные вероятности и сумму 1', () => {
    for (const cp of [-400, -200, 0, 200, 400]) {
      const w = wdlFromCp(cp)
      expect(w.win + w.draw + w.loss).toBeCloseTo(1, 6)
      expect(w.win).toBeGreaterThanOrEqual(0)
      expect(w.loss).toBeGreaterThanOrEqual(0)
    }
    expect(wdlFromCp(200).win).toBeGreaterThan(wdlFromCp(0).win)
    expect(wdlFromCp(-200).loss).toBeGreaterThan(wdlFromCp(0).loss)
    expect(expectedScore(0)).toBeCloseTo(0.5, 6)
  })
})

describe('классификация ходов', () => {
  const input = (over: Partial<Parameters<typeof classifyMove>[0]> = {}) => ({
    loss: 0, wdlBefore: wdl(0.5, 0.35, 0.15), wdlAfter: wdl(0.5, 0.35, 0.15),
    resultChange: 0, isBook: false, isForced: false, missedMate: false, complexity: 0,
    ...over,
  })
  it('распознаёт лучший и отличный ходы', () => {
    expect(classifyMove(input({ loss: 0 }))).toBe('best')
    expect(classifyMove(input({ loss: 10 }))).toBe('excellent')
    expect(classifyMove(input({ loss: 30 }))).toBe('good')
  })
  it('распознаёт неточность, ошибку и зевок по потере', () => {
    expect(classifyMove(input({ loss: 70 }))).toBe('inaccuracy')
    expect(classifyMove(input({ loss: 150 }))).toBe('mistake')
    expect(classifyMove(input({ loss: 250 }))).toBe('blunder')
  })
  it('распознаёт упущенную возможность по потере перевеса', () => {
    const result = classifyMove(input({ loss: 60, wdlBefore: wdl(0.6, 0.3, 0.1), wdlAfter: wdl(0.2, 0.4, 0.4), resultChange: 0.25 }))
    expect(result).toBe('miss')
  })
  it('распознаёт переход из ничейной позиции в проигранную как зевок', () => {
    expect(classifyMove(input({ loss: 120, wdlBefore: wdl(0.3, 0.5, 0.2), wdlAfter: wdl(0.1, 0.2, 0.7), resultChange: 0.35 }))).toBe('blunder')
  })
  it('распознаёт переход из выигранной позиции в ничейную как упущенную возможность', () => {
    expect(classifyMove(input({ loss: 90, wdlBefore: wdl(0.7, 0.2, 0.1), wdlAfter: wdl(0.4, 0.5, 0.1), resultChange: 0.18 }))).toBe('miss')
  })
  it('распознаёт пропущенный форсированный мат', () => {
    expect(classifyMove(input({ loss: 80, missedMate: true }))).toBe('miss')
  })
  it('распознаёт вынужденный и теоретический ход', () => {
    expect(classifyMove(input({ loss: 0, isForced: true }))).toBe('forced')
    expect(classifyMove(input({ loss: 20, isBook: true }))).toBe('book')
  })
  it('распознаёт превосходный ход по сложности', () => {
    expect(classifyMove(input({ loss: 0, complexity: 0.9 }))).toBe('great')
  })
})

describe('гениальные ходы', () => {
  it('не отмечает очевидный или вынужденный ход', () => {
    expect(detectBrilliant({ loss: 0, traits: ['forced'], complexity: 0.9, alternatives: [], evalBefore: 0, evalAfter: 0, isForced: true, isBook: false })).toEqual([])
    expect(detectBrilliant({ loss: 0, traits: [], complexity: 0.3, alternatives: [], evalBefore: 0, evalAfter: 0, isForced: false, isBook: false })).toEqual([])
  })
  it('отмечает обоснованную жертву с высокой сложностью', () => {
    const reasons = detectBrilliant({ loss: 5, traits: ['sacrifice', 'capture'], complexity: 0.8, alternatives: [{ uci: 'x', san: 'x', score: 0, loss: 120, wdl: wdl(0.3, 0.3, 0.4) }], evalBefore: 50, evalAfter: 60, isForced: false, isBook: false })
    expect(reasons).toContain('sacrifice')
  })
  it('не отмечает жертву, ухудшающую позицию', () => {
    expect(detectBrilliant({ loss: 40, traits: ['sacrifice'], complexity: 0.8, alternatives: [], evalBefore: 0, evalAfter: -80, isForced: false, isBook: false })).toEqual([])
  })
})

describe('точность и критические моменты', () => {
  it('вычисляет точность хода по экспоненте', () => {
    expect(moveAccuracy(0)).toBe(100)
    expect(moveAccuracy(260)).toBeCloseTo(36.8, 1)
  })
  it('считает среднюю потерю и критические ошибки', () => {
    const moves = [base({ loss: 0 }), base({ loss: 100, category: 'mistake' }), base({ loss: 250, category: 'blunder' })]
    expect(averageLoss(moves)).toBeCloseTo(116.7, 1)
    expect(criticalCount(moves)).toBe(1)
  })
  it('находит критические моменты только по подтверждённым ошибкам', () => {
    const moves = [base({ loss: 0 }), base({ ply: 2, san: 'f3', loss: 250, category: 'blunder', evalAfter: -300 })]
    const critical = criticalMoments(moves)
    expect(critical.some(m => m.kind === 'worst-blunder')).toBe(true)
    expect(critical[0].ply).toBe(2)
  })
})

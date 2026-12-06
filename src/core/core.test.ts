import { describe, expect, it } from 'vitest'
import { Chess } from 'chess.js'
import { readFileSync } from 'node:fs'
import { automaticOutcome, claimReason, play, replay, START, validatePosition } from './chess'
import { defaultConfig, flag, gameBoard, gamePgn, moveGame, newGame, parsePgn, pause, stepGame } from './game'
import { chooseStyleMove } from './engine'
import { accuracy, classify, dailyPuzzle, gameStats, identifyOpening, openingIndex, seriesRating } from './study'
import type { EngineLine, Opening, Puzzle } from './types'

describe('правила и позиции', () => {
  it('проверяет рокировку, взятие на проходе и выбор превращения', () => {
    const castling = new Chess('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1')
    expect(play(castling, 'e1g1')?.san).toBe('O-O')
    expect(castling.get('f1')).toEqual({ type: 'r', color: 'w' })
    const enPassant = replay(START, ['e2e4', 'a7a6', 'e4e5', 'd7d5', 'e5d6'])
    expect(enPassant.get('d5')).toBeUndefined()
    expect(enPassant.get('d6')?.type).toBe('p')
    const promotion = new Chess('8/1P6/8/8/8/2k5/8/6K1 w - - 0 1')
    expect(play(promotion, 'b7b8')).toBeUndefined()
    expect(play(promotion, 'b7b8n')?.promotion).toBe('n')
  })
  it('находит мат, пат, недостаток материала и правила ничьей', () => {
    expect(automaticOutcome(replay(START, ['f2f3', 'e7e5', 'g2g4', 'd8h4']))).toEqual({ winner: 'b', reason: 'Мат' })
    expect(automaticOutcome(new Chess('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1'))?.reason).toBe('Пат')
    expect(automaticOutcome(new Chess('7k/8/4K3/8/8/8/8/8 w - - 0 1'))?.reason).toBe('Недостаточно материала')
    const loop = ['g1f3', 'g8f6', 'f3g1', 'f6g8']
    const three = replay(START, [...loop, ...loop])
    expect(claimReason(three)).toBe('Троекратное повторение')
    expect(automaticOutcome(three)).toBeUndefined()
    expect(automaticOutcome(replay(START, Array.from({ length: 4 }, () => loop).flat()))?.reason).toBe('Пятикратное повторение')
    expect(claimReason(new Chess('7k/8/4K3/8/8/8/8/R7 w - - 100 80'))).toBe('Правило 50 ходов')
    expect(automaticOutcome(new Chess('7k/8/4K3/8/8/8/8/R7 w - - 150 80'))?.reason).toBe('Правило 75 ходов')
  })
  it('отклоняет некорректные права, невозможный шах и поле взятия на проходе', () => {
    expect(() => validatePosition('7k/8/8/8/8/8/8/4K3 w K - 0 1')).toThrow(/рокировки/)
    expect(() => validatePosition('7k/8/8/8/8/8/8/4K2R w - - 0 1')).toThrow(/под шахом/)
    expect(() => validatePosition('7k/8/8/8/8/8/8/4K3 w - d6 0 1')).toThrow(/взятия на проходе/)
    expect(validatePosition(START).fen()).toBe(START)
  })
})

describe('жизненный цикл игры', () => {
  it('восстанавливает историю, показания часов и время хода после паузы', () => {
    const first = { ...newGame({ ...defaultConfig, minutes: 1, increment: 2 }, START, 1000), anchor: 1000, paused: false }
    const a = pause(first, 1300)
    const resumed = { ...a, paused: false, anchor: 5000 }
    const b = moveGame(resumed, 'e2e4', 5900)
    const c = moveGame(b, 'c7c5', 6200)
    expect(c.clock).toEqual({ w: 60800, b: 61700 })
    expect(c.plies[0].spent).toBe(1200)
    const checkpoint = JSON.parse(JSON.stringify(pause(c, 6700))) as typeof c
    expect(gameBoard(checkpoint).history()).toEqual(['e4', 'c5'])
    const undone = stepGame(checkpoint, -1)
    expect(undone.plies).toHaveLength(0)
    expect(undone.clock.w).toBe(60000)
    const redone = stepGame(undone, 1)
    expect(redone.plies).toEqual(c.plies)
    expect(redone.clock).toEqual(c.clock)
  })
  it('не позволяет ходить после флага и определяет, может ли соперник поставить мат', () => {
    const start = { ...newGame(defaultConfig), anchor: 1000, paused: false, clock: { w: 20, b: 100 } }
    expect(moveGame(start, 'e2e4', 1030).plies).toHaveLength(0)
    expect(flag(start, 1030).outcome?.winner).toBe('b')
    const noMate = { ...start, fen: '7k/8/8/5K2/8/8/8/1R6 w - - 0 1' }
    expect(flag(noMate, 1030).outcome).toEqual({ reason: 'Время истекло, мат невозможен' })
  })
  it('импортирует коллекцию PGN и сохраняет нестандартный FEN', () => {
    const a = parsePgn('[Event "A"]\n[Result "1-0"]\n\n1. e4 e5 1-0')[0]
    const config = { ...defaultConfig, minutes: 0 }
    const b = newGame(config, '8/1P6/8/8/8/2k5/8/6K1 w - - 0 1')
    const promoted = moveGame({ ...b, paused: false }, 'b7b8q')
    const [first, second] = parsePgn(gamePgn(a) + '\n\n' + gamePgn(promoted))
    expect(first.outcome?.winner).toBe('w')
    expect(second.fen).toBe(b.fen)
    expect(second.plies[0].uci).toBe('b7b8q')
  })
})

describe('локальные данные и метрики', () => {
  const openings = JSON.parse(readFileSync('public/data/openings.json', 'utf8')) as Opening[]
  const puzzles = JSON.parse(readFileSync('public/data/puzzles.json', 'utf8')) as Puzzle[]
  it('проверяет все дебютные линии и выборку решений Lichess', () => {
    const index = openingIndex(openings)
    expect(openings.length).toBeGreaterThan(3800)
    for (const o of openings) expect(replay(START, o.moves).fen().startsWith(o.key)).toBe(true)
    expect(puzzles.length).toBeGreaterThan(13000)
    for (const puzzle of puzzles.filter((_, index) => index % 59 === 0)) expect(replay(puzzle.fen, puzzle.moves)).toBeInstanceOf(Chess)
    expect(dailyPuzzle(puzzles, new Date(2026, 11, 6))).toBe(dailyPuzzle(puzzles, new Date(2026, 11, 6, 21)))
    const o = openings.find(opening => opening.eco === 'B90')!
    const start = newGame(defaultConfig)
    const game = { ...start, plies: o.moves.map(uci => ({ uci, spent: 0, clock: start.clock })) }
    expect(identifyOpening(game, index)?.eco).toBe('B90')
  }, 30000)
  it('считает реальные результаты, локальный рейтинг и точность', () => {
    const game = newGame(defaultConfig)
    const win = { ...game, outcome: { winner: 'w' as const, reason: 'Мат' } }
    const stats = gameStats([win, { ...win, imported: true }, { ...game, outcome: { reason: 'Партия прервана' } }], [])
    expect(stats.wins).toBe(1)
    expect(stats.draws).toBe(0)
    expect(stats.rating).toBeGreaterThan(1200)
    expect(stats.accuracy).toBeUndefined()
    expect(accuracy(0)).toBe(100)
    expect(accuracy(260)).toBeCloseTo(36.8)
    expect(classify(200, false)).toBe('Грубая ошибка')
    expect(seriesRating([{ id: 'x', at: 1, puzzleId: 'y', success: true, hinted: false, seconds: 1, rating: 1200, themes: [] }])).toBe(1214)
  })
  it('соблюдает бюджет оценки при стилизации и учитывает ослабленный ответ', () => {
    const lines: EngineLine[] = [
      { depth: 10, pv: ['e2e4'], centipawns: 35, mate: null },
      { depth: 10, pv: ['d2d4'], centipawns: 10, mate: null },
      { depth: 10, pv: ['a2a3'], centipawns: -500, mate: null },
    ]
    expect(chooseStyleMove(new Chess(), lines, defaultConfig, 'd2d4', () => 0.9)).toBe('d2d4')
    expect(chooseStyleMove(new Chess(), lines, defaultConfig, 'e2e4', () => 0.9)).toBe('e2e4')
  })
})

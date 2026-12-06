import { describe, expect, it } from 'vitest'
import { gameBoard, defaultConfig, gamePgn, moveGame, newGame, parsePgn, stepGame } from './game'
import { eligibleForRating, gameStats } from './study'
import { addTab, archiveFuture, closeTab, emptyDesk, engineFor, engineOwnsTurn, forkGame } from './workbench'
import { START } from './chess'
import type { Game } from './types'

const pgn = `[Event "First"]
[White "Alpha"]
[Black "Beta"]
[Result "1-0"]
[TimeControl "600+5"]

1.e4 $1 {centre [%clk 0:09:59]} (1.d4 d5 (1...Nf6 $5) 2.c4) e5
2.Nf3 Nc6 {[%clk 0:09:52.5]} 1-0

[Event "Black to move"]
[SetUp "1"]
[FEN "8/5k2/8/8/3K4/8/4Q3/8 b - - 0 24"]
[Result "*"]

24...Kg6 25.Qe6+ *`

const resume = (game: Game, anchor: number): Game => ({ ...game, paused: false, anchor })

describe('PGN workspace import', () => {
  it('round-trips individual records, nested variations, clocks, headers and NAGs', () => {
    const [first, second] = parsePgn(pgn)
    expect(first.plies.map(ply => ply.uci)).toEqual(['e2e4', 'e7e5', 'g1f3', 'b8c6'])
    expect(first.plies[0].clock.w).toBe(599_000)
    expect(first.plies[3].clock.b).toBe(592_500)
    expect(first.outcome?.winner).toBe('w')
    expect(first.pgn?.notes[0]).toMatchObject({ ply: 1, branch: 'main', nags: ['$1'], clock: '0:09:59' })
    const parent = first.pgn?.branches.find(branch => branch.parent === 'main')
    expect(parent?.moves).toEqual(['d2d4', 'd7d5', 'c2c4'])
    expect(first.pgn?.branches.find(branch => branch.parent === parent?.id)?.moves).toEqual(['d2d4', 'g8f6'])
    expect([gamePgn(first), gamePgn(second)].join('\n\n')).toBe(pgn)
    expect(second.plies.map(move => move.uci)).toEqual(['f7g6', 'e2e6'])
    expect(eligibleForRating(first)).toBe(false)
  })

  it('validates plain sequences and identifies malformed nested lines', () => {
    const text = '1. e4 e5 2. Nf3'
    expect(gamePgn(parsePgn(text)[0])).toBe(text)
    expect(() => parsePgn('1.e4 (1.d4 Nf3) e5')).toThrow('Недопустимый ход')
    expect(() => parsePgn('1.e4 (1.d4')).toThrow('Не закрыта скобка')
  })
})

describe('game branches', () => {
  it('restores exact clocks and spent time for repeated undo and redo', () => {
    let game = resume(newGame(defaultConfig, START, 1000), 1000)
    game = moveGame(game, 'e2e4', 1500, 'player')
    game = moveGame(game, 'c7c5', 2100, 'engine')
    game = moveGame(game, 'g1f3', 2450, 'player')
    const first = stepGame(game, -1, 2500, 2)
    expect(first.clock).toEqual(game.plies[0].clock)
    expect(first.elapsed).toBe(500)
    const root = stepGame(first, -1, 2600, 1)
    expect(root.clock).toEqual({ w: 600_000, b: 600_000 })
    const end = stepGame(stepGame(root, 1, 2700, 1), 1, 2800, 2)
    expect(end.clock).toEqual(game.clock)
    expect(end.plies).toEqual(game.plies)
    expect(end.elapsed).toBe(1450)
    const branch = forkGame(game, 1, 'Variation', undefined, 2600)
    expect(branch.parent).toEqual({ id: game.id, ply: 1 })
    expect(branch.plies).toEqual(first.plies)
    expect(branch.clock).toEqual(first.clock)
    expect(gameBoard(branch).fen()).toBe(gameBoard(first).fen())
    expect(archiveFuture(first).parent?.ply).toBe(1)
    expect(archiveFuture(first).plies).toEqual(game.plies)
  })

  it('hands back control after a single override and excludes affected games from rating', () => {
    const game = resume(newGame(defaultConfig, START, 1000), 1000)
    const played = moveGame(game, 'e2e4', 1500, 'player')
    expect(engineOwnsTurn(played)).toBe(true)
    expect(engineOwnsTurn({ ...played, manualTurn: true })).toBe(false)
    const overridden = moveGame({ ...played, manualTurn: true }, 'c7c5', 1600, 'override')
    expect(overridden.manualTurn).toBe(false)
    expect(eligibleForRating(overridden)).toBe(false)
    const engines: Game = { ...overridden, mode: 'engines', config: { ...defaultConfig, blackEngine: 'maia' } }
    expect(engineFor(engines, 'w')).toBe('stockfish')
    expect(engineFor(engines, 'b')).toBe('maia')
    expect(engineOwnsTurn(engines)).toBe(true)
    expect(engineOwnsTurn({ ...engines, mode: 'manual' })).toBe(false)
    expect(gameStats([{ ...engines, outcome: { winner: 'w', reason: 'test' } }], []).games).toEqual([])
  })
})

it('closes and reopens tabs without merging analysis state', () => {
  const a = { id: 'a', kind: 'analysis', title: 'A', document: { fen: START, moves: ['e2e4'], at: 1 } } as const
  const b = { id: 'b', kind: 'analysis', title: 'B', document: { fen: START, moves: ['d2d4'], at: 0 } } as const
  const first = addTab(emptyDesk, { ...a, document: { ...a.document, moves: [...a.document.moves] } })
  const open = addTab(first, { ...b, document: { ...b.document, moves: [...b.document.moves] } })
  const closed = closeTab(open, 'b')
  expect(closed.selected).toBe('a')
  expect(closed.closed).toEqual([b])
  expect(addTab(closed, closed.closed[0])).toEqual(open)
})

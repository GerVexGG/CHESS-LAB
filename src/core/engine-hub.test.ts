import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { replay, START } from './chess'
import { chooseStyleMove } from './engine'
import { defaultConfig } from './game'
import { chooseBookMove, OpeningBook, positionKey } from './opening-book'
import type { EngineLine, Opening } from './types'

const line = (id: string, name: string, moves: string[]): Opening => ({ id, name, eco: 'D00', moves, key: '' })
const queen = line('queen', "Queen's Gambit", ['d2d4','g8f6','g1f3','d7d5','c2c4','e7e6'])
const sicilian = line('sicilian', 'Sicilian Defense', ['e2e4','c7c5','g1f3','d7d6'])
const french = line('french', 'French Defense', ['e2e4','e7e6','d2d4','d7d5'])
const rows = [queen, sicilian, french]
const config = { ...defaultConfig, repertoire: 'line', openingId: sicilian.id }
const personal = new Set<string>()

describe('position-indexed opening book', () => {
  it('forces a legal line for either color and falls back after a deviation', () => {
    const book = new OpeningBook()
    rows.forEach(row => expect(book.add(row)).toBe(true))
    expect(book.options(new Chess(), [], config, personal).map(row => row.uci)).toEqual(['e2e4'])
    expect(book.options(replay(START, ['e2e4']), ['e2e4'], config, personal).map(row => row.uci)).toEqual(['c7c5'])
    expect(book.options(replay(START, ['e2e4','c7c5','a2a3']), [], config, personal)).toEqual([])
    expect(book.add(line('invalid', 'Invalid', ['e2e4', 'd7d4']))).toBe(false)
    expect(book.byId.has('invalid')).toBe(false)
  })

  it('matches a transposition while keeping castling rights and capturable en passant distinct', () => {
    const book = new OpeningBook()
    book.add(queen)
    const alternate = ['g1f3','d7d5','d2d4','g8f6']
    const board = replay(START, alternate)
    expect(positionKey(board)).toEqual(positionKey(replay(START, queen.moves.slice(0, 4))))
    expect(book.options(board, alternate, { ...config, openingId: queen.id }, personal)).toMatchObject([{ uci: 'c2c4', exact: false }])
    expect(positionKey(new Chess(START))).not.toBe(positionKey(new Chess(START.replace('KQkq', '-'))))
    const passant = replay(START, ['e2e4','a7a6','e4e5','d7d5'])
    expect(positionKey(passant)).not.toBe(positionKey(new Chess(passant.fen().replace(' d6 ', ' - '))))
  })

  it('prefers an unvisited legal response under identical random input', () => {
    const book = new OpeningBook()
    rows.forEach(row => book.add(row))
    const played = ['e2e4']
    const options = book.options(replay(START, played), played, { ...config, repertoire: 'anti' }, personal,
      { id: 'start', times: 4, moves: { c7c5: 4 } })
    expect(chooseBookMove(options, true, false, () => .35)?.uci).toBe('c7c5')
    expect(chooseBookMove(options, true, true, () => .35)?.uci).toBe('e7e6')
  })
})

it('diversity cannot exceed the allowed evaluation loss', () => {
  const lines: EngineLine[] = [
    { depth: 12, pv: ['e2e4'], centipawns: 20, mate: null },
    { depth: 12, pv: ['d2d4'], centipawns: 10, mate: null },
    { depth: 12, pv: ['h2h4'], centipawns: -260, mate: null },
  ]
  const diverse = { ...defaultConfig, diversity: 100, maxLoss: 70, policy: 'random' as const }
  expect(chooseStyleMove(new Chess(), lines, diverse, 'e2e4', () => .99)).toBe('d2d4')
})

import { describe, expect, it } from 'vitest'
import { Chess } from 'chess.js'
import { adjustStrength, humanChoice, oddsFen, makeOpponent, chooseOpponent, prepareOpponent, importOpponent } from './opponents'
import { legalPolicy, objectiveLoss } from './human-moves'
import { chooseRareBookMove, OpeningBook } from './opening-book'
import { START } from './chess'
import { newTournament, tournamentTable } from './opponent-lab'
import { defaultConfig, newGame } from './game'
import { targetStrength, targetEloBand } from './difficulty'
import { matchStrength } from './match-strength'
import type { EngineEntry } from './types'

const stockfish: EngineEntry = { id: 'stockfish', name: 'Stockfish', adapter: 'uci', options: {}, disabled: false }
const unknown: EngineEntry = { id: 'test', name: 'Test', adapter: 'uci', exe: 'test.exe', options: {}, disabled: false }

describe('opponent profiles and evidence', () => {
  it('normalizes only the full distribution of unique legal moves', () => {
    const board = new Chess()
    const policy = board.moves({ verbose: true }).map(move => ({ uci: move.lan, probability: .05 }))
    expect(legalPolicy(board, { bestMove: 'e2e4', lines: [], policy })).toHaveLength(20)
    const invalid = [...policy.slice(1), policy[1]]
    const result = legalPolicy(board, { bestMove: 'e2e4', lines: [], policy: invalid })
    expect(result).toEqual([{ uci: 'e2e4', rank: 1 }])
  })

  it('limits mistakes to scored and model-supported candidates', () => {
    const config = { ...defaultConfig, maxLoss: 80, diversity: 100, style: { ...defaultConfig.style, mistakes: 100 } }
    const board = new Chess()
    const candidates = [{ uci: 'a2a3', rank: 1, probability: .6, loss: 130 }, { uci: 'g1f3', rank: 2, probability: .3, loss: 35 },
      { uci: 'd2d4', rank: 3, probability: .1, loss: 5 }]
    expect(humanChoice(board, config, 'maia3', 'stockfish', candidates, 'e2e4', false, () => 0).uci).toBe('g1f3')
    expect(humanChoice(board, config, 'maia3', 'stockfish', candidates, 'e2e4', true).decision.source).toBe('guard')
  })

  it('keeps strict random choices on one strength scale', () => {
    const rows = [makeOpponent('Unknown', 'custom', { engine: 'test', elo: 1400 }), makeOpponent('Stockfish', 'club', { elo: 1400 })]
    expect(chooseOpponent(rows, [stockfish, unknown], { bounds: [1300, 1500], unit: 'шкала настроек Stockfish' }, () => 0)?.name).toBe('Stockfish')
  })

  it('adapts only between comparable, completed games', () => {
    const profile = makeOpponent('Adaptive')
    profile.policy.adapt = 'soft'
    const gameConfig = { ...profile.config, opponent: profile.policy }
    const result = { count: 10, accuracy: 95, errors: 0 }
    const win = () => ({ ...newGame(gameConfig), outcome: { winner: 'w' as const, reason: 'Мат' } })
    expect(adjustStrength(profile, [win(), win()], result, 10, [stockfish]).elo).toBe(gameConfig.elo)
    const wins = [win(), win(), win()]
    const adapted = adjustStrength(profile, wins, result, 10, [stockfish])
    expect(adapted.elo).toBeGreaterThan(gameConfig.elo)
    expect(adapted.elo).toBeLessThanOrEqual(gameConfig.elo + 70)
    expect(adapted.reason).toMatch(/3 партий/)
    expect(adjustStrength(profile, wins, result, 1, [stockfish]).elo).toBe(gameConfig.elo)
  })

  it('never ranks a centipawn line above a verified mate by score magnitude alone', () => {
    expect(objectiveLoss({ depth: 8, centipawns: null, mate: 2, pv: ['e2e4'] },
      { depth: 8, centipawns: 2000, mate: null, pv: ['d2d4'] })).toBeGreaterThan(180)
  })

  it('copies a profile into independent game settings and blocks imported executable options', () => {
    const profile = makeOpponent('Saved')
    const state = { games: [], reviews: [], entries: [stockfish] }
    const a = prepareOpponent(profile, defaultConfig, state)
    const b = prepareOpponent(profile, { ...defaultConfig, player: 'b' }, state)
    a.opponent.repertoire.w.weights.test = 4
    expect(b.opponent.repertoire.w.weights.test).toBeUndefined()
    const raw = { ...profile, config: { ...profile.config, nativeOptions: { EvalFile: 'external.file' }, threads: 900 } }
    const restored = importOpponent(JSON.stringify(raw), [stockfish])
    expect(restored.config.nativeOptions).toBeUndefined()
    expect(restored.config.threads).toBe(32)
  })

  it('removes the relevant castling right for rook odds', () => {
    const fen = oddsFen('w', 'r')
    const board = new Chess(fen)
    expect(board.get('a8')).toBeUndefined()
    expect(fen.split(' ')[2]).toBe('KQk')
    expect(new Chess(oddsFen('b', 'pp')).get('f2')).toBeUndefined()
  })

  it('uses per-line weights, forbids banned entries and prefers less repeated moves', () => {
    const book = new OpeningBook()
    book.add({ id: 'e4', name: 'Open Game', eco: 'C20', key: '', moves: ['e2e4'] })
    book.add({ id: 'd4', name: 'Queen Pawn', eco: 'D00', key: '', moves: ['d2d4'] })
    const board = new Chess(START)
    const choices = book.options(board, [], { ...defaultConfig, repertoire: 'weighted' }, new Set(), undefined,
      { mode: 'weighted', depth: 12, antiRepeat: true, weights: { e4: 0, d4: 7 } })
    expect(choices.map(row => [row.uci, row.weight])).toEqual([['d2d4', 7]])
    const a = { uci: 'e2e4', weight: 2, visitCount: 4 }
    const b = { uci: 'd2d4', weight: 2, visitCount: 0 }
    expect(chooseRareBookMove([a,b], () => .25)).toBe(b)
  })

  it('pairs opponents with mirrored colors from the same starting position', () => {
    const participants = [makeOpponent('A'), makeOpponent('B'), makeOpponent('C')]
    const options = { participants, depth: 7, timeMs: 200, threads: 1, hash: 24, nodes: 0, minutes: 0,
      increment: 0, parallel: 2, repeats: 2, openingBook: false, starts: 'varied' as const, maxPly: 30 }
    const roundRobin = newTournament('Robin', { ...options, mode: 'round-robin' })
    const reference = newTournament('Reference', { ...options, mode: 'reference' })
    expect(roundRobin.rounds).toHaveLength(12)
    expect(reference.rounds).toHaveLength(8)
    for (let i = 0; i < roundRobin.rounds.length; i += 2) {
      const [a,b] = roundRobin.rounds.slice(i,i+2)
      expect([a.white, a.black, a.fen]).toEqual([b.black, b.white, b.fen])
    }
  })

  it('reports actual strength controls independently of numeric targets', () => {
    expect([200, 600, 1000, 1400, 1800, 2200, 2600].map(targetEloBand)).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(targetStrength(stockfish, 1750)).toMatchObject({ elo: 1750, strict: true, applied: 'UCI Elo 1750' })
    expect(targetStrength(stockfish, 800, false, { depth: 1, think: 50 })).toMatchObject({ skill: 1, depth: 1, time: 50, strict: false })
    expect(targetStrength({ ...unknown, adapter: 'maia' }, 1200)).toMatchObject({ elo: 1300, strict: false })
    expect(targetStrength({ ...unknown, adapter: 'maia3' }, 950)).toMatchObject({ elo: 950, strict: false })
  })

  it('requires paired game results and diverse positions before showing a strength index', () => {
    const profile = makeOpponent('Aggressor', 'aggressive', { targetElo: 1750, profile: 'Агрессор' })
    const tournament = newTournament('Character', { participants: [profile], mode: 'character', depth: 7, timeMs: 200, threads: 1,
      hash: 24, nodes: 0, minutes: 0, increment: 0, parallel: 1, repeats: 24, openingBook: false, starts: 'varied', maxPly: 300 })
    const rounds = tournament.rounds.map(round => ({ ...round, game: { ...newGame(defaultConfig, round.fen),
      outcome: { reason: 'Мат', winner: round.white === profile.id ? 'w' as const : 'b' as const } } }))
    expect(tournament.strengthProfiles?.map(row => row.config.targetElo)).toEqual([1750,1750])
    expect(tournamentTable({ ...tournament, rounds })[0]).toMatchObject({ pairs: 24, positions: 6, scorePercent: 100 })
    const reference = tournament.options.participants[1].id
    const measured = matchStrength({ ...tournament, rounds }, profile.id, reference)
    expect(measured).toMatchObject({ paired: 24, starts: 6, proportion: 1, index: undefined })
    expect(measured.interval?.[0]).toBeLessThan(0.5)
    rounds[1].game.outcome.reason = 'Ничья по лимиту полуходов турнира'
    expect(tournamentTable({ ...tournament, rounds })[0]).toMatchObject({ pairs: 23, scored: 46 })
    expect(matchStrength({ ...tournament, rounds }, profile.id, reference).counts).toMatchObject({ limit: 1, natural: 47 })
  })

  it('only publishes a reference difference when the interval is narrow and all games are complete', () => {
    const profile = makeOpponent('Candidate')
    const reference = makeOpponent('Reference')
    const tournament = newTournament('Validation', { participants: [reference, profile], mode: 'reference', depth: 10,
      timeMs: 300, threads: 1, hash: 24, nodes: 0, minutes: 0, increment: 0, parallel: 1,
      repeats: 50, openingBook: false, starts: 'varied', maxPly: 300, validation: true })
    const rounds = tournament.rounds.map(round => ({ ...round,
      game: { ...newGame(defaultConfig, round.fen), outcome: { reason: 'Пат' } } }))
    expect(matchStrength({ ...tournament, rounds }, profile.id, reference.id)).toMatchObject({ paired: 50, starts: 50, proportion: .5, index: 0 })
    const failed = { ...rounds[0], error: 'timeout' }
    const incomplete = matchStrength({ ...tournament, rounds: [failed, ...rounds.slice(1)] }, profile.id, reference.id)
    expect(incomplete).toMatchObject({ paired: 49, index: undefined, counts: { failure: 1 } })
  })
})

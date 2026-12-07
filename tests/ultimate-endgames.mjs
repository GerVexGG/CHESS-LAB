import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const browser = await chromium.connectOverCDP('http://127.0.0.1:' + (process.env.CHESS_LAB_CDP ?? '9340'))
const page = browser.contexts()[0].pages().find(row => row.url().includes(':1420'))
assert.ok(page)
const output = resolve('.downloads/strength-1.6.2')
const folder = process.env.CHESS_LAB_SYZYGY || resolve(output, 'syzygy')
try {
  const result = await page.evaluate(async syzygy => {
    const { engineSearch, opponentMove } = await import('/src/core/engine.ts')
    const { defaultConfig, newGame, moveGame, gameBoard } = await import('/src/core/game.ts')
    const { ultimateConfig } = await import('/src/core/difficulty.ts')
    const { replay } = await import('/src/core/chess.ts')
    const search = (fen, options = {}) => engineSearch('reliability', {
      fen, maximum: true, multiPv: 1, depth: 22, timeMs: 450, threads: 1, hash: 32, syzygy: '', ...options,
    }, false)
    const config = ultimateConfig({ ...defaultConfig, minutes: 0 }, 'fast')
    const cases = ['7k/5Q2/6K1/8/8/8/8/8 w - - 0 1', 'k7/8/1QK5/8/8/8/8/8 w - - 0 1',
      'k7/8/2K5/2Q5/8/8/8/8 w - - 0 1', '8/5k2/8/8/3K4/8/4Q3/8 w - - 0 1']
    const mates = []
    for (const fen of cases) {
      const result = await search(fen)
      const board = replay(fen)
      const stalemates = board.moves({ verbose: true }).filter(move => replay(fen, [move.lan]).isStalemate()).map(move => move.lan)
      const line = result.lines[0]
      const principal = replay(fen, line.pv)
      mates.push({ fen, mate: line.mate, move: result.bestMove, stalemates, finishes: principal.isCheckmate() })
    }
    const perpet = '6k1/6p1/8/7Q/8/rr6/8/2K5 w - - 0 1'
    const sequence = ['h5e8','g8h7','e8h5','h7g8','h5e8','g8h7','e8h5']
    let loop = { ...newGame(config, perpet), paused: false, anchor: Date.now() }
    for (const move of sequence) loop = moveGame(loop, move)
    const perpetualStart = await opponentMove(newGame(config, perpet), 'reliability')
    const repetition = await opponentMove(loop, 'reliability')
    const forcedByChecks = sequence.filter((_, index) => index % 2 === 0).every((_, index) => {
      const board = replay(perpet, sequence.slice(0, index * 2 + 1))
      return board.inCheck() && board.moves().length === 1
    })
    const lost = '8/5k2/8/8/3K4/8/4Q3/8 b - - 0 1'
    const defense = await search(lost, { multiPv: 4, timeMs: 800 })
    let game = { ...newGame(config, cases[3]), paused: false, anchor: Date.now() }
    for (let i = 0; i < 32 && !game.outcome; i++) {
      const move = await opponentMove(game, 'reliability')
      if (!move.uci) break
      game = moveGame(game, move.uci)
    }
    const table = await search('8/5k2/8/8/3K4/8/4R3/8 w - - 0 1', { syzygy, depth: 12 })
    const trapFen = '8/8/8/8/2k5/r1n5/pR6/K7 w - - 0 84'
    const trap = await search(trapFen, { depth: 24, timeMs: 1100 })
    const captures = ['a3b3', 'c4b3'].map(move => replay(trapFen, ['b2b3', move]).isStalemate())
    return { mates, forcedByChecks, perpetual: perpetualStart.uci, repetition: { uci: repetition.uci, draw: repetition.draw },
      defense: { move: defense.bestMove, alternatives: defense.lines.map(line => [line.pv[0], line.mate]),
        legal: gameBoard(newGame(config, lost)).moves({ verbose: true }).some(move => move.lan === defense.bestMove) },
      conversion: { plies: game.plies.length, outcome: game.outcome }, syzygy: { move: table.bestMove, hits: table.tbHits },
      trap: { move: trap.bestMove, score: trap.lines[0]?.centipawns, captures } }
  }, folder)
  await mkdir(output, { recursive: true })
  await writeFile(resolve(output, 'ultimate-endgames.json'), JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result, null, 2))
  assert.ok(new Set(result.mates.map(row => row.mate).filter(n => n > 0)).size >= 3)
  assert.ok(result.mates.some(row => row.stalemates.length && !row.stalemates.includes(row.move)))
  assert.equal(result.perpetual, 'h5e8')
  assert.equal(result.forcedByChecks, true)
  assert.equal(result.repetition.draw, 'Троекратное повторение')
  assert.equal(result.defense.legal, true)
  assert.equal(result.conversion.outcome.winner, 'w')
  assert.ok(result.syzygy.hits > 0)
  assert.equal(result.trap.move, 'b2b3')
  assert.deepEqual(result.trap.captures, [true, true])
} finally { await browser.close() }

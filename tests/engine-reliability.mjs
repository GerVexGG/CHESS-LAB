import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { Chess } from 'chess.js'
import { chromium } from 'playwright-core'

const destination = process.env.CHESS_LAB_RELIABILITY_DIR ?? '.downloads/reliability-1.6'
await mkdir(destination, { recursive: true })
const browser = await chromium.connectOverCDP('http://127.0.0.1:' + (process.env.CHESS_LAB_CDP || '9340'))
const page = browser.contexts()[0].pages().find(tab => tab.url().includes(':1420'))
assert.ok(page)
const invoke = (command, args = {}) => page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), {command,args})
const report = []
try {
  const entries = (await invoke('engine_inventory')).filter(row => !row.disabled && (row.exe || ['stockfish','maia'].includes(row.id)))
  const sf = entries.find(row => row.id === 'stockfish')
  for (const [index, entry] of entries.entries()) {
    const board = new Chess(), fen = board.fen(), moves = []
    const row = { id: entry.id, moves, searches: 0, reused: 0, stopped: 0, errors: [], testSide: index % 2 ? 'b' : 'w' }
    for (let ply = 0; ply < Number(process.env.CHESS_LAB_PLIES || 40) && !board.isGameOver(); ply++) {
      const tested = board.turn() === row.testSide
      const engine = tested ? entry : sf
      const request = { channel: 'reliability', token: crypto.randomUUID(), engine: engine.id, entry: engine, fen, moves, depth: tested ? 7 : 5,
        timeMs: engine.adapter === 'leela' ? 95 : 60, multiPv: 1, threads: 1, hash: 32, maximum: true, idleSeconds: 25,
        limits: { threads: 4, memory: 512, parallel: 3 }, priority: 5 }
      let accepted = false
      for (let attempt = 0; attempt < 2 && !accepted; attempt++) {
        try {
          const result = await invoke('search_engine', { request: { ...request, token: crypto.randomUUID(), coldStart: attempt > 0 } })
          const move = board.moves({ verbose: true }).find(move => move.lan === result.bestMove)
          if (!move) throw Error('Non-legal bestmove ' + result.bestMove)
          board.move(move); moves.push(move.lan); accepted = true
          if (tested) { row.searches++; row.reused += Number(result.reused); row.stopped += Number(result.recovered) }
        } catch (reason) { row.errors.push({ ply, engine: engine.id, attempt, reason: String(reason) }) }
      }
      if (!accepted) break
    }
    row.ended = board.isGameOver()
    await invoke('stop_engine_tasks', { engine: null })
    report.push(row)
    await writeFile(destination + '/games.json', JSON.stringify(report, null, 2))
    console.log(row.id, moves.length, row.searches, row.reused, row.errors.length)
  }
  assert.ok(report.length >= 34)
  assert.deepEqual(report.filter(row => row.moves.length < 30 && !row.ended), [])
  assert.deepEqual((await invoke('engine_diagnostics')).idle, [])
} finally { await invoke('stop_engine_tasks', { engine: null }).catch(() => {}); await browser.close() }

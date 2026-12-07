import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { Chess } from 'chess.js'
import { chromium } from 'playwright-core'

const browser = await chromium.connectOverCDP('http://127.0.0.1:' + (process.env.CHESS_LAB_CDP ?? '9340'))
const page = browser.contexts()[0].pages().find(tab => tab.url().includes(':1420'))
assert.ok(page)
const invoke = (command, args = {}) => page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), { command, args })
const start = new Chess().fen()
const position = '8/5k2/8/8/3K4/8/4Q3/8 w - - 0 1'
const history = ['e2e5', 'f7f8']
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const rows = []
const resultDir = process.env.CHESS_LAB_POOL_OUT ?? '.downloads/coach-1.4'
const defaults = { depth: 8, timeMs: 450, multiPv: 2, threads: 1, hash: 24,
  idleSeconds: 12, limits: { threads: 2, parallel: 2, memory: 128 }, priority: 1 }

try {
  const entries = await invoke('engine_inventory')
  for (const entry of entries.filter(row => !row.disabled && (row.exe || ['stockfish', 'maia'].includes(row.id)))) {
    const row = { id: entry.id, bytes: entry.bytes ?? null, version: entry.version, managed: Boolean(entry.managed) }
    rows.push(row)
    const request = parameters => ({ ...defaults, engine: entry.id, entry, channel: 'diagnostic', token: crypto.randomUUID(), ...parameters })
    async function search(fen, moves = [], channel = 'diagnostic') {
      const counter = performance.now()
      const result = await invoke('search_engine', { request: request({ fen, moves, channel }) })
      const board = new Chess(fen)
      for (const move of moves) board.move(move)
      assert.ok(board.moves({ verbose: true }).some(move => move.lan === result.bestMove), JSON.stringify({ fen, moves, result }))
      assert.ok(result.identity?.name)
      return { san: board.move(result.bestMove).san, move: result.bestMove, startupMs: result.startupMs, wallMs: Math.round(performance.now() - counter),
        pid: result.pid, reused: result.reused, options: result.identity.options.map(option => option.name), name: result.identity.name,
        lines: result.lines.length, maxDepth: Math.max(0, ...result.lines.map(line => line.depth)) }
    }
    try {
      await invoke('stop_engine_tasks', { engine: entry.id })
      row.cold = await search(start)
      row.warm = await search(position)
      row.history = await search(position, history, 'game:7a1fc012-4623-4bd5-8b36-bb3a5acf6e28')
      assert.equal(row.warm.pid, row.cold.pid)
      assert.equal(row.history.pid, row.cold.pid)
      assert.equal(row.warm.reused, true)
      const pending = request({ fen: start, moves: [], depth: 50, timeMs: 5000 })
      const task = invoke('search_engine', { request: pending }).then(value => ({ value }), problem => ({ error: String(problem) }))
      for (let i = 0; i < 20; i++) {
        const diag = await invoke('engine_diagnostics')
        if (diag.active.some(item => item.engine === entry.id && item.pid)) break
        if (await Promise.race([task, sleep(10)])) break
      }
      await invoke('cancel_engine', { channel: pending.channel, token: pending.token })
      const status = await task
      row.cancelled = /cancelled/.test(status.error ?? '')
      row.finishedBeforeCancel = Boolean(status.value?.bestMove)
      assert.ok(row.cancelled || row.finishedBeforeCancel)
      await invoke('stop_engine_tasks', { engine: entry.id })
      assert.throws(() => process.kill(row.cold.pid, 0), { code: 'ESRCH' })
      row.restart = await search(start)
      assert.equal(row.restart.reused, false)
      if (entry.managed) {
        const hash = createHash('sha256')
        for await (const buffer of createReadStream(entry.exe)) hash.update(buffer)
        row.exeSha256 = hash.digest('hex')
      }
      console.log(entry.id, row.cold.wallMs, row.warm.wallMs, row.history.san, row.cancelled ? 'cancelled' : 'finished before cancel')
    } catch (error) {
      row.error = String(error)
      console.warn(entry.id, row.error)
    } finally {
      await invoke('stop_engine_tasks', { engine: entry.id })
      await mkdir(resultDir, { recursive: true })
      await writeFile(resultDir + '/engine-pool.json', JSON.stringify(rows, null, 2))
    }
  }
  const stockfish = entries.find(entry => entry.id === 'stockfish')
  const expires = await invoke('search_engine', { request: { ...defaults, engine: stockfish.id, entry: stockfish,
    channel: 'diagnostic', token: crypto.randomUUID(), fen: start, moves: [], idleSeconds: 1 } })
  await sleep(1850)
  assert.throws(() => process.kill(expires.pid, 0), { code: 'ESRCH' })
  console.log('Idle expiry verified')
  assert.equal((await invoke('engine_diagnostics')).active.length, 0)
  if (rows.some(row => row.error)) process.exitCode = 1
} finally {
  await invoke('stop_engine_tasks', { engine: null })
  await browser.close()
}

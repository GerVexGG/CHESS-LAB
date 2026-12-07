import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const browser = await chromium.connectOverCDP('http://127.0.0.1:' + (process.env.CHESS_LAB_CDP ?? '9340'))
const page = browser.contexts()[0].pages().find(p => p.url().includes(':1420'))
assert.ok(page)
const invoke = (command, args = {}) => page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), { command, args })
const position = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const make = (entry, timeMs = 9000) => ({
  entry, channel: 'diagnostic', token: crypto.randomUUID(), engine: entry.id,
  fen: position, moves: [], depth: 35, timeMs, multiPv: 1, threads: 1, hash: 32, priority: 1, idleSeconds: 0,
})
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const result = {}
try {
  for (const engine of (await invoke('engine_inventory')).filter(row => !row.managed)) {
    if (engine.disabled || !engine.exe && !['stockfish','maia'].includes(engine.id)) continue
    const request = make(engine)
    const running = invoke('search_engine', { request }).then(value => ({ value }), error => ({ error: String(error) }))
    let pid
    for (let i = 0; i < 100 && !pid; i++) {
      const diagnostics = await invoke('engine_diagnostics')
      pid = diagnostics.active.find(row => row.channel === 'diagnostic' && row.engine === engine.id)?.pid
      if (!pid) {
        const outcome = await Promise.race([running, delay(20)])
        if (outcome) break
      }
    }
    if (pid) await invoke('cancel_engine', { channel: request.channel, token: request.token })
    const outcome = await running
    if (!pid) assert.ok(outcome.value?.bestMove, JSON.stringify(outcome))
    else assert.match(outcome.error ?? outcome.value?.bestMove ?? '', /cancelled|^[a-h][1-8][a-h][1-8][qrbn]?$/)
    if (pid) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
    const reuse = await invoke('search_engine', { request: { ...make(engine, 350), depth: 7 } })
    assert.match(reuse.bestMove, /^[a-h][1-8][a-h][1-8][qrbn]?$/)
    result[engine.id] = { cancelled: outcome.error === 'cancelled' || outcome.error?.includes('cancelled') || false,
      completedBeforeCancellation: Boolean(outcome.value), pid: pid ?? null, repeatedMove: reuse.bestMove }
  }
  const running = await invoke('engine_diagnostics')
  assert.deepEqual(running.active, [])
  if (process.env.CHESS_LAB_TEST_OLLAMA !== '0') {
    const address = 'http://127.0.0.1:11434'
    const model = 'qwen3:8b'
    const token = crypto.randomUUID()
    const ollama = invoke('ollama_test', { address, model, timeout: 45000, keepAlive: 0, token }).then(value => ({ value }), error => ({ error: String(error) }))
    for (let i = 0; i < 50; i++) {
      if ((await invoke('engine_diagnostics')).gpuReserved) break
      await delay(20)
    }
    await invoke('ollama_cancel', { token })
    assert.match((await ollama).error ?? '', /отменён/)
    result.ollamaCancel = true
    const entry = (await invoke('engine_inventory')).find(row => row.id === 'leela' && row.exe)
    if (entry) {
      try {
        const retained = await invoke('ollama_test', { address, model, timeout: 45000, keepAlive: 25, token: crypto.randomUUID() })
        assert.match(retained.response, /ready/i)
        const active = await fetch(address + '/api/ps').then(response => response.json())
        const gpu = active.models.some(row => row.name === model && row.size_vram > 0)
        if (gpu) {
          await assert.rejects(invoke('search_engine', { request: make(entry, 350) }), /Ollama/)
          result.ollamaGpuInterlock = true
        }
      } finally {
        await invoke('ollama_unload', { address, model })
      }
    }
  }
  console.log(result)
} finally {
  await mkdir('.downloads/engine-hub-evidence', { recursive: true })
  await writeFile('.downloads/engine-hub-evidence/processes.json', JSON.stringify(result, null, 2))
  await browser.close()
}

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const root = resolve('.downloads/reliability-1.6')
await mkdir(root, { recursive: true })
const directory = await mkdtemp(join(root, 'protocol-'))
const exe = join(directory, 'uci-engine.exe')
execFileSync('rustc', ['tests/fixtures/uci-engine.rs', '-o', exe], { windowsHide: true })
const browser = await chromium.connectOverCDP('http://127.0.0.1:' + (process.env.CHESS_LAB_CDP ?? '9340'))
const page = browser.contexts()[0].pages().find(row => row.url().includes(':1420'))
assert.ok(page)
try {
  await page.reload()
  await page.locator('.dashboard-header h1').waitFor()
  const evidence = await page.evaluate(async exe => {
    const { defaultConfig, moveGame, newGame, pause } = await import('/src/core/game.ts')
    const { useLab, flush } = await import('/src/core/store.ts')
    const { interruptGame, moveEngineNow } = await import('/src/core/game-runtime.ts')
    const engine = { id: 'engine-fixture', name: 'UCI fixture', exe, adapter: 'uci', disabled: false, oneShot: true, options: {} }
    const state = useLab.getState()
    const get = id => useLab.getState().games.find(game => game.id === id)
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
    async function until(predicate, description) {
      const deadline = Date.now() + 15000
      while (Date.now() < deadline) {
        if (predicate()) return
        await sleep(25)
      }
      throw Error('Ожидание: ' + description)
    }
    function start(mode, pace) {
      const game = newGame({ ...defaultConfig, engine: engine.id, think: 40, depth: 5, minutes: 0,
        nativeOptions: { 'Fixture mode': mode }, repertoire: 'any', pace: pace ?? { mode: 'instant' } })
      const after = moveGame({ ...game, paused: false, anchor: Date.now() }, 'e2e4')
      state.runGame(after)
      return after.id
    }
    const ids = []
    state.put('engineEntries', engine)
    try {
      const stopped = start('stop')
      ids.push(stopped)
      await until(() => get(stopped)?.plies.length === 2, 'ход после stop')
      const recovered = get(stopped).plies[1]
      const late = start('late')
      ids.push(late)
      await until(() => get(late)?.technicalFailure, 'отчёт после двух таймаутов')
      const failed = get(late)
      const failure = useLab.getState().engineFailures.find(row => row.id === failed.technicalFailure)
      await flush()
      const saved = await window.__TAURI_INTERNALS__.invoke('read_workspace')
      state.updateGame({ ...failed, config: { ...failed.config, nativeOptions: { 'Fixture mode': 'normal' } },
        technicalFailure: undefined, paused: false, anchor: Date.now() })
      await until(() => get(late)?.plies.length === 2, 'повтор на сохранённой позиции')

      const delayed = start('normal', { mode: 'custom', min: 1500, max: 1500 })
      ids.push(delayed)
      await until(() => useLab.getState().gameEngineStages[delayed] === 'delay', 'искусственная пауза')
      state.updateGame({ ...get(delayed), viewPly: 0 })
      await sleep(1750)
      const browsed = get(delayed).plies.length
      state.updateGame({ ...get(delayed), viewPly: null })
      await until(() => useLab.getState().gameEngineStages[delayed] === 'delay', 'искусственная пауза после возврата')
      moveEngineNow(get(delayed))
      await until(() => get(delayed)?.plies.length === 2, 'ход сейчас')
      return { recovered, failure, savedFailure: saved.engineFailures.some(row => row.id === failure.id),
        savedPly: saved.games.find(game => game.id === late).plies.length, retry: get(late).plies.map(row => row.uci),
        browsed, expedited: get(delayed).plies[1] }
    } finally {
      for (const id of ids) {
        interruptGame(id)
        if (get(id)) state.updateGame(pause(get(id)))
      }
      state.remove('engineEntries', engine.id)
      await flush()
    }
  }, exe)
  assert.equal(evidence.recovered.uci, 'e7e5')
  assert.match(evidence.recovered.decision.recovery, /bestmove/)
  assert.equal(evidence.failure.task.stage, 'stop')
  assert.equal(evidence.failure.task.timeoutMs, 1500)
  assert.ok(evidence.failure.task.pid && evidence.failure.log?.length)
  assert.match(evidence.failure.recovery, /Новый процесс/)
  assert.equal(evidence.savedFailure, true)
  assert.equal(evidence.savedPly, 1)
  assert.deepEqual(evidence.retry, ['e2e4', 'e7e5'])
  assert.equal(evidence.browsed, 1)
  assert.equal(evidence.expedited.uci, 'e7e5')
  assert.ok(evidence.expedited.decision.delayMs < 1000)
  console.log('Game recovered after stop, saved terminal diagnostics, resumed from the same position and cancelled a pending move while browsing')
} finally { await browser.close() }

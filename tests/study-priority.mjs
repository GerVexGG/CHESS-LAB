import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.connectOverCDP('http://127.0.0.1:' + (process.env.CHESS_LAB_CDP ?? '9340'))
const page = browser.contexts()[0].pages().find(tab => tab.url().includes(':1420'))
assert.ok(page)
try {
  await page.reload()
  await page.locator('.dashboard-header h1').waitFor()
  const result = await page.evaluate(async () => {
    const { useLab } = await import('/src/core/store.ts')
    const { newTournament, runTournament, stopTournament } = await import('/src/core/opponent-lab.ts')
    const { defaultConfig, newGame } = await import('/src/core/game.ts')
    const { makeOpponent } = await import('/src/core/opponents.ts')
    const { ultimateConfig } = await import('/src/core/difficulty.ts')
    const state = useLab.getState()
    state.patchSettings({ limits: { ...state.settings[0].limits, parallel: 1 } })
    const participants = [makeOpponent('SF A', 'custom', { max: true }), makeOpponent('SF B', 'custom', { max: true })]
    const data = newTournament('Приоритет игровой вкладки', { mode: 'match', participants, depth: 26, timeMs: 850,
      threads: 1, hash: 24, nodes: 0, minutes: 0, increment: 0, parallel: 1, repeats: 1, openingBook: false, starts: 'standard', maxPly: 20 })
    state.put('tournaments', data)
    const task = runTournament(data.id)
    const diagnostics = async () => (await window.__TAURI_INTERNALS__.invoke('engine_diagnostics')).active
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
    async function until(fn, label) {
      const end = Date.now() + 10000
      while (Date.now() < end) {
        if (await fn()) return
        await sleep(25)
      }
      throw Error('Ожидание: ' + label)
    }
    const progress = () => useLab.getState().tournaments.find(item => item.id === data.id).rounds[0].game.plies.length
    await until(async () => (await diagnostics()).some(row => row.channel === 'tournament:' + data.rounds[0].id && row.stage === 'search'), 'поиск турнира')
    const initial = progress()
    const game = newGame(ultimateConfig({ ...defaultConfig, player: 'b', minutes: 0 }, 'unlimited'))
    state.runGame({ ...game, mode: 'versus', paused: false, anchor: Date.now() })
    try {
      await until(async () => {
        const active = await diagnostics()
        return active.some(row => row.channel === 'game:' + game.id && row.stage === 'search') &&
          !active.some(row => row.channel.startsWith('tournament:'))
      }, 'ход игрока вытеснил расчёт турнира')
      await sleep(500)
      const during = progress()
      state.updateGame({ ...useLab.getState().games.find(row => row.id === game.id), paused: true, anchor: null })
      await until(() => progress() > during, 'турнир продолжился из прежней позиции')
      return { initial, during, resumed: progress() }
    } finally {
      stopTournament(data.id, 'paused')
      await task
    }
  })
  assert.equal(result.initial, result.during)
  assert.ok(result.resumed > result.during)
  console.log('Foreground game preempted a running calibration search. The queue resumed at the same ply.')
} finally { await browser.close() }

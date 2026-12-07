import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'

// Use the running Vite server and an isolated copy of the 1.4 test profile.
const original = resolve('.downloads/native-1.4/chess-lab.sqlite3')
const folder = resolve('.downloads/opponents-1.5/upgrade-' + Date.now())
const database = resolve(folder, 'chess-lab.sqlite3')
await mkdir(folder, { recursive: true })
const copy = spawn('python', ['-c', [
  'import sqlite3,sys',
  'from pathlib import Path',
  "with sqlite3.connect(Path(sys.argv[1]).as_uri()+'?mode=ro', uri=True) as source:",
  '    with sqlite3.connect(sys.argv[2]) as destination:',
  '        source.backup(destination)',
].join('\n'), original, database], { stdio: 'inherit', windowsHide: true })
assert.equal(await new Promise(resolve => copy.once('exit', resolve)), 0)
const port = 9351
const endpoint = 'http://127.0.0.1:' + port
const exe = resolve('src-tauri/target/debug/chess-lab.exe')
let browser, child, page
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
async function launch() {
  child = spawn(exe, [], { stdio: 'ignore', windowsHide: true, env: { ...process.env, CHESS_LAB_DEV_DATA: folder,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + port + ' --disable-background-networking' } })
  for (let i = 0; i < 100; i++) {
    if (child.exitCode != null) throw Error('App closed before WebView startup')
    const targets = await fetch(endpoint + '/json/list').then(res => res.json()).catch(() => [])
    if (targets.some(tab => tab.url.includes(':1420'))) break
    await sleep(160)
  }
  browser = await chromium.connectOverCDP(endpoint)
  page = browser.contexts()[0].pages().find(tab => tab.url().includes(':1420'))
  assert.ok(page)
  await page.locator('.dashboard-header h1').waitFor()
}
async function close() {
  const done = new Promise(resolve => child.once('exit', resolve))
  await page.getByRole('button', { name: 'Закрыть приложение' }).click().catch(error => {
    if (!/closed|detached/.test(String(error))) throw error
  })
  assert.equal(await Promise.race([done, sleep(10000).then(() => 'timeout')]), 0)
  await browser.close().catch(() => undefined)
  browser = undefined
}

try {
  await launch()
  const prepared = await page.evaluate(async () => {
    const { useLab, flush } = await import('/src/core/store.ts')
    const { makeOpponent } = await import('/src/core/opponents.ts')
    const { calibrate, cancelCalibration, newTournament, runTournament, stopTournament } = await import('/src/core/opponent-lab.ts')
    const state = useLab.getState()
    if (!state.coachChats.length || !state.desks[0].tabs.length) throw Error('1.4 fixture needs chats and desk tabs')
    const counts = { games: state.games.length, chats: state.coachChats.length, tabs: state.desks[0].tabs.length }
    const participants = [makeOpponent('SF test', 'custom'), makeOpponent('Maia test', 'custom', { engine: 'maia' })]
    const tournament = newTournament('Restart verification', { mode: 'match', participants, repeats: 1, depth: 8, timeMs: 150,
      nodes: 0, threads: 1, hash: 16, minutes: 0, increment: 0, parallel: 1, openingBook: false, starts: 'standard', maxPly: 8 })
    state.put('tournaments', tournament)
    const running = runTournament(tournament.id)
    for (let i = 0; i < 200; i++) {
      if (useLab.getState().tournaments.find(row => row.id === tournament.id)?.rounds[0].game?.plies.length) break
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    stopTournament(tournament.id, 'paused')
    await running
    const profile = makeOpponent('Stockfish standard calibration', 'strong', { max: true }, 'calibration-stockfish')
    await calibrate(profile, 1, () => {
      if ((useLab.getState().calibrations.find(row => row.id === profile.id)?.progress?.completed ?? 0) >= 2) cancelCalibration()
    }, 'standard')
    const measurements = useLab.getState().calibrations.find(row => row.id === profile.id)
    await flush()
    const current = useLab.getState().tournaments.find(row => row.id === tournament.id)
    return { counts, id: tournament.id, plies: current.rounds[0].game.plies.map(ply => ply.uci), measurements }
  })
  assert.ok(prepared.plies.length)
  assert.equal(prepared.measurements.progress.completed, 2)
  await close()
  await launch()
  const restored = await page.evaluate(async id => {
    const { useLab, flush } = await import('/src/core/store.ts')
    const { calibrate, runTournament } = await import('/src/core/opponent-lab.ts')
    const { makeOpponent } = await import('/src/core/opponents.ts')
    const state = useLab.getState()
    const tournament = state.tournaments.find(row => row.id === id)
    const plies = tournament.rounds[0].game.plies.map(ply => ply.uci)
    const counts = { games: state.games.length, chats: state.coachChats.length, tabs: state.desks[0].tabs.length }
    await runTournament(id)
    const profile = makeOpponent('Stockfish standard calibration', 'strong', { max: true }, 'calibration-stockfish')
    await calibrate(profile, 1, () => {}, 'standard')
    const measurements = useLab.getState().calibrations.find(row => row.id === profile.id)
    await flush()
    return { plies, counts, completed: useLab.getState().tournaments.find(row => row.id === id).status, measurements }
  }, prepared.id)
  assert.deepEqual(restored.plies, prepared.plies)
  assert.deepEqual(restored.counts, prepared.counts)
  assert.equal(restored.completed, 'done')
  assert.equal(restored.measurements.progress.completed, 24)
  assert.equal(restored.measurements.samples.length, 24)
  assert.deepEqual(restored.measurements.samples.slice(0, 2), prepared.measurements.samples)
  await close()
  console.log('Previous SQLite retained games, tabs and chats. A match and a standard calibration resumed after process restart')
} finally {
  await browser?.close().catch(() => undefined)
  if (child?.exitCode === null) child.kill()
}

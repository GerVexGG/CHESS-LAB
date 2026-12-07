import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'

assert.ok(process.argv[2], 'Provide the SQLite database to copy as the only argument')
const source = resolve(process.argv[2])
const root = resolve('.downloads/integration-1.6.3')
await mkdir(root, { recursive: true })
const profile = await mkdtemp(join(root, 'sqlite-copy-'))
const copy = join(profile, 'chess-lab.sqlite3')
const port = process.env.CHESS_LAB_MIGRATION_CDP ?? '9359'
const endpoint = 'http://127.0.0.1:' + port
const pause = ms => new Promise(done => setTimeout(done, ms))
const python = `
from contextlib import closing
from hashlib import sha256
import json
from pathlib import Path
import sqlite3
import sys

source, destination, mode = sys.argv[1:]
with closing(sqlite3.connect(Path(source).resolve().as_uri() + '?mode=ro', uri=True)) as db:
    if mode == 'backup':
        with closing(sqlite3.connect(destination)) as target:
            db.backup(target)
    rows = db.execute('SELECT collection, id, payload, updated_at FROM records ORDER BY collection, id').fetchall()
    counts = dict(db.execute('SELECT collection, count(*) FROM records GROUP BY collection'))
    print(json.dumps({'version': db.execute('PRAGMA user_version').fetchone()[0],
          'integrity': db.execute('PRAGMA integrity_check').fetchone()[0], 'counts': counts,
          'digest': sha256(json.dumps(rows).encode()).hexdigest(), 'records': len(rows)}))
`
function snapshot(path, mode = 'read') {
  return JSON.parse(execFileSync('python', ['-c', python, path, copy, mode], { encoding: 'utf8', windowsHide: true }))
}
const original = snapshot(source, 'backup')
assert.equal(original.integrity, 'ok')
assert.ok(original.records > 0)
assert.deepEqual(snapshot(copy), original)

const app = spawn(resolve('src-tauri/target/debug/chess-lab.exe'), [], { stdio: 'ignore', windowsHide: true, env: {
  ...process.env, CHESS_LAB_DEV_DATA: profile, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + port,
} })
let browser, page
try {
  for (let i = 0; i < 100; i++) {
    const targets = await fetch(endpoint + '/json/list').then(r => r.json()).catch(() => [])
    if (targets.some(row => row.url.includes(':1420'))) break
    if (app.exitCode != null) throw Error('App exited during SQLite compatibility check')
    await pause(150)
  }
  browser = await chromium.connectOverCDP(endpoint)
  page = browser.contexts()[0].pages().find(row => row.url().includes(':1420'))
  assert.ok(page)
  await page.locator('.dashboard-header h1').waitFor()
  const sets = ['opponents', 'calibrations', 'tournaments', 'tournamentGames', 'engineFailures', 'personalities',
    'exercises', 'srs', 'studyPlans', 'puzzleSets']
  const totals = await page.evaluate(async sets => {
    const invoke = window.__TAURI_INTERNALS__.invoke
    const { flush, useLab } = await import('/src/core/store.ts')
    const before = await invoke('read_workspace')
    for (const collection of sets) {
      if (!Array.isArray(useLab.getState()[collection])) throw Error('Store missing ' + collection)
    }
    const id = crypto.randomUUID()
    try {
      for (const collection of sets) await invoke('write_record', { collection, id, record: { id, marker: collection } })
      const merged = await invoke('read_workspace')
      for (const collection of sets) {
        const marker = merged[collection].find(row => row.id === id)
        if (marker?.marker !== collection) throw Error('Collection collision ' + collection)
      }
    } finally {
      for (const collection of sets) await invoke('delete_record', { collection, id })
    }
    await flush()
    return Object.fromEntries(Object.entries(before).map(([key, value]) => [key, value.length]))
  }, sets)
  assert.deepEqual(totals, original.counts)
  const ended = once(app, 'exit')
  await page.getByRole('button', { name: 'Закрыть приложение', exact: true }).click()
  assert.equal((await ended)[0], 0)
  assert.deepEqual(snapshot(copy), original)
  assert.deepEqual(snapshot(source), original)
  console.log('SQLite compatibility verified', { version: original.version, records: original.records,
    occupiedCollections: Object.keys(original.counts).length, verifiedCollections: sets.length, integrity: original.integrity })
} finally {
  await browser?.close()
  if (app.exitCode == null) app.kill()
}

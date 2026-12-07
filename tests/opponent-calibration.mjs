import assert from 'node:assert/strict'
import { writeFile, mkdir } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const browser = await chromium.connectOverCDP('http://127.0.0.1:' + (process.env.CHESS_LAB_CDP ?? '9340'))
const page = browser.contexts()[0].pages().find(tab => tab.url().includes(':1420'))
assert.ok(page)
const directory = '.downloads/opponents-1.5'
const samples = []
try {
  await mkdir(directory, { recursive: true })
  const entries = await page.evaluate(async () => {
    const { getEngineEntries } = await import('/src/core/store.ts')
    const { availableOpponentEngine } = await import('/src/core/opponents.ts')
    return getEngineEntries().filter(availableOpponentEngine).map(row => ({ id: row.id, name: row.name }))
  })
  for (const entry of entries) {
    const result = await page.evaluate(async ({ id, name, tag }) => {
      const { makeOpponent } = await import('/src/core/opponents.ts')
      const { useLab } = await import('/src/core/store.ts')
      const { calibrate, calibrationSummary } = await import('/src/core/opponent-lab.ts')
      const profile = makeOpponent(name, 'custom', { engine: id, max: true }, 'calibration-' + id + tag)
      try { await calibrate(profile, 1, () => {}) } catch { /* Preserve the measured checkpoint. */ }
      const row = useLab.getState().calibrations.find(row => row.id === profile.id)
      return { id, name, measured: calibrationSummary(row), error: row?.error, strength: row?.strength }
    }, { ...entry, tag: process.env.CHESS_LAB_CALIBRATION_TAG ?? '' })
    samples.push(result)
    console.log(result.id, result.measured.n, result.measured.averageLoss, result.error ?? '')
    await writeFile(directory + '/calibration.json', JSON.stringify(samples, null, 2))
  }
  assert.ok(samples.length >= 34, '1.4 inventory remains available')
  assert.deepEqual(samples.filter(row => row.error || row.measured.n < 8), [])
} finally { await browser.close() }

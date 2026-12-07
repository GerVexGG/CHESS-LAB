import { readdir, readFile, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const dir = '.downloads/strength-1.6.2'
const files = await readdir(dir)
const read = async probe => {
  const all = await Promise.all(files.filter(file => new RegExp('^personality-' + probe + '(?:-.*)?\\.json$').test(file))
    .map(file => readFile(dir + '/' + file, 'utf8').then(JSON.parse)))
  const rows = new Map()
  for (const row of all.flat()) {
    if (!row.error) rows.set(JSON.stringify([row.engine, row.name, row.budget, row.styledColor, row.fen, row.entries?.map(entry => entry.fen)]), row)
  }
  return [...rows.values()]
}
const data = [await read('positions'), await read('games')]
const browser = await chromium.connectOverCDP('http://127.0.0.1:' + (process.env.CHESS_LAB_CDP ?? '9340'))
try {
  const page = browser.contexts()[0].pages().find(row => row.url().includes(':1420'))
  const ids = [...new Set(data.flat().map(row => row.engine))]
  const entries = await page.evaluate(async ids => {
    const rows = await window.__TAURI_INTERNALS__.invoke('engine_inventory')
    return rows.filter(row => ids.includes(row.id))
  }, ids)
  const fingerprints = await page.evaluate(entries => window.__TAURI_INTERNALS__.invoke('engine_fingerprints', { entries }), entries)
  const rows = {}
  for (const [index, source] of data.entries()) {
    for (const item of source) {
      if (item.error || !fingerprints[item.engine]) continue
      const moves = index === 0 ? item.entries : item.moves.filter(move => move.side === item.styledColor)
      const engine = rows[item.engine] ??= {}
      const result = engine[item.name] ??= { samples: 0, applied: 0, changed: 0, games: 0, methods: {} }
      result.games += Number(index === 1)
      for (const move of moves) {
        result.samples++
        const method = move.method ?? 'fallback'
        result.methods[method] = (result.methods[method] ?? 0) + 1
        if (method !== 'fallback') result.applied++
        if (method !== 'fallback' && move.baseline && move.baseline !== (move.uci ?? move.move)) result.changed++
      }
    }
  }
  const compact = Object.fromEntries(Object.entries(rows).map(([id, profiles]) => [id, { fingerprint: fingerprints[id], profiles }]))
  await writeFile(dir + '/personality-support.json', JSON.stringify(compact, null, 2))
  if (process.argv.includes('--update')) await writeFile('src/core/personality-baseline.json', JSON.stringify(compact) + '\n')
  console.table(Object.entries(compact).map(([engine, { profiles }]) => ({ engine, profiles: Object.keys(profiles).length,
    samples: Object.values(profiles).reduce((sum, row) => sum + row.samples, 0) })))
} finally { await browser.close() }

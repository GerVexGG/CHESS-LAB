import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const target = '.downloads/reliability-1.6'
const browser = await chromium.connectOverCDP('http://127.0.0.1:' + (process.env.CHESS_LAB_CDP ?? '9340'))
const page = browser.contexts()[0].pages().find(tab => tab.url().includes(':1420'))
assert.ok(page)
try {
  const data = await page.evaluate(async () => {
    const { engineSearch, chooseStyleMove } = await import('/src/core/engine.ts')
    const { START, replay } = await import('/src/core/chess.ts')
    const { defaultConfig } = await import('/src/core/game.ts')
    const { ultimatePresets } = await import('/src/core/difficulty.ts')
    const { personalityFeatures, personalities } = await import('/src/core/personalities.ts')
    const { calibrationPositions } = await import('/src/core/opponent-lab.ts')
    const from = (line, position) => ({ position, fen: replay(START, line.split(' ')).fen() })
    const cases = [...calibrationPositions,
      from('e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7', 'Испанская'),
      from('d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 g1f3 e8g8', 'Староиндийская'),
      from('e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 c8f5 e4g3 f5g6', 'Каро-Канн'),
      from('c2c4 e7e5 b1c3 g8f6 g2g3 d7d5 c4d5 f6d5 f1g2', 'Английская'),
      from('d2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 d5c4 a2a4', 'Славянская'),
      from('e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 g8f6 b1c3', 'Шотландская'),
      from('g1f3 d7d5 g2g3 c7c5 f1g2 b8c6 e1g1 e7e5', 'Рети')]
    const selections = []
    for (const sample of cases) {
      const board = replay(sample.fen)
      if (board.isGameOver()) continue
      const { lines } = await engineSearch('calibration', { fen: sample.fen, multiPv: 8, threads: 1, hash: 32,
        depth: 11, timeMs: 500, maximum: true }, false)
      if (!lines.length) continue
      const choices = {}
      for (const profile of Object.keys(personalities)) {
        const move = chooseStyleMove(board, lines, { ...defaultConfig, profile, diversity: 0, maxLoss: 145 }, undefined, () => .8)
        const index = lines.findIndex(row => row.pv[0] === move)
        if (index >= 0) choices[profile] = { move, features: personalityFeatures(board, move, { index, principal: lines[index].pv }) }
      }
      selections.push({ position: sample.position, choices })
    }
    const benchmark = []
    for (const [threads, hash] of [[1,32],[2,64],[4,128],[6,256],[8,512],[10,512]]) {
      for (const sample of cases.slice(4,8)) {
        const time = performance.now()
        const result = await engineSearch('calibration', { fen: sample.fen, multiPv: 1, depth: 30, timeMs: 475,
          threads, hash, maximum: true, limits: { threads: 10, memory: 768, parallel: 3 } }, false)
        benchmark.push({ threads, hash, position: sample.position, elapsed: Math.round(performance.now() - time),
          depth: result.lines[0]?.depth, nodes: result.nodes, nps: result.nps })
      }
    }
    const presetRuns = []
    for (const preset of [ultimatePresets.fast, ultimatePresets.balanced, ultimatePresets.deep]) {
      for (const sample of cases.slice(4,8)) {
        const start = performance.now()
        const result = await engineSearch('calibration', { fen: sample.fen, multiPv: 1, depth: preset.depth, timeMs: preset.think,
          threads: preset.threads, hash: preset.hash, maximum: true, limits: { threads: 10, memory: 768, parallel: 3 } }, false)
        presetRuns.push({ name: preset.name, position: sample.position, elapsed: Math.round(performance.now() - start),
          depth: result.lines[0]?.depth, move: result.bestMove })
      }
    }
    return { selections, benchmark, presetRuns }
  })
  const pairs = [['Агрессор','Защитник'],['Гамбист','Материалист'],['Хаос','Перфекционист'],
    ['Эндшпилист','Охотник на короля'],['Стратег','Тактик'],['Душитель','Экспериментатор']]
  const stats = pairs.map(([left,right]) => {
    const common = data.selections.filter(row => row.choices[left] && row.choices[right])
    return { left, right, same: common.filter(row => row.choices[left].move === row.choices[right].move).length, n: common.length }
  })
  await mkdir(target, { recursive: true })
  await writeFile(target + '/styles.json', JSON.stringify({ ...data, stats }, null, 2))
  console.table(stats)
  assert.ok(stats.every(row => row.n >= 12 && row.n - row.same >= 3))
  assert.ok(data.presetRuns.every(row => row.move && row.depth))
} finally { await browser.close() }

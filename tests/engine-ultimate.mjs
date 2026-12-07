import assert from 'node:assert/strict'
import { Chess } from 'chess.js'
import { chromium } from 'playwright-core'

const browser = await chromium.connectOverCDP('http://127.0.0.1:' + (process.env.CHESS_LAB_CDP ?? '9340'))
const page = browser.contexts()[0].pages().find(row => row.url().includes(':1420'))
assert.ok(page)
try {
  await page.reload()
  await page.locator('.dashboard-header h1').waitFor()
  await page.locator('.sidebar').getByRole('button', { name: 'Движки', exact: true }).click()
  await page.waitForFunction(() => [...document.querySelectorAll('.engine-card')].slice(0, 8)
    .filter(card => card.querySelector('.tag')?.textContent === 'Проверен').length === 8)
  const result = await page.evaluate(async () => {
    const { engineSearch, expediteEngine, opponentMove } = await import('/src/core/engine.ts')
    const { START, replay } = await import('/src/core/chess.ts')
    const { newGame, defaultConfig } = await import('/src/core/game.ts')
    const { ultimateConfig } = await import('/src/core/difficulty.ts')
    const baselines = (await import('/src/core/engine-baseline.json')).default
    const inventory = await window.__TAURI_INTERNALS__.invoke('engine_inventory')
    const entries = inventory.filter(row => row.id in baselines && !row.disabled && (row.exe || ['stockfish','maia'].includes(row.id)))
    const hashes = await window.__TAURI_INTERNALS__.invoke('engine_fingerprints', { entries })
    const original = entries.find(row => row.id === 'stockfish')
    const getLog = () => window.__TAURI_INTERNALS__.invoke('engine_diagnostics')
    const check = await engineSearch('reliability', { fen: START, timeMs: 180, maximum: true, coldStart: true, multiPv: 1,
      entry: { ...original, options: { 'UCI_LimitStrength': true, 'UCI_Elo': 1350, 'Skill Level': 2 } } }, false)
    const log = (await getLog()).log.filter(row => row.channel === 'reliability').map(row => row.message)
    const moves = ['e2e4','e7e5','f1c4','b8c6','d1h5','g8f6']
    const mate = await engineSearch('reliability', { fen: START, moves, maximum: true, timeMs: 300, multiPv: 1 }, false)
    const board = replay(START, moves)
    board.move(mate.bestMove)
    const infinite = engineSearch('reliability', { fen: START, infinite: true, maximum: true, multiPv: 1, threads: 2, hash: 64 }, false)
    for (let i = 0; i < 80; i++) {
      if ((await getLog()).active.some(row => row.channel === 'reliability' && row.stage === 'search')) break
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    await new Promise(resolve => setTimeout(resolve, 250))
    const didStop = await expediteEngine('reliability')
    const stopped = await infinite
    const ending = newGame(ultimateConfig({ ...defaultConfig, minutes: 0 }, 'fast'), '7k/8/7K/8/8/8/5Q2/8 b - - 99 1')
    const claim = await opponentMove(ending, 'reliability')
    return { log, san: board.history().at(-1), mate: board.isCheckmate(), ordinary: check.bestMove, didStop, stopped: stopped.bestMove,
      claim: { move: claim.uci, reason: claim.draw },
      baseline: entries.map(row => [row.id, { match: hashes[row.id] === baselines[row.id].fingerprint, actual: hashes[row.id] }]) }
  })
  assert.ok(result.log.includes('setoption name UCI_LimitStrength value false'))
  assert.ok(result.log.includes('setoption name Skill Level value 20'))
  assert.ok(!result.log.find(line => line.startsWith('setoption name UCI_Elo')))
  assert.equal(result.mate, true)
  assert.ok(result.didStop)
  assert.ok(new Chess().moves({ verbose: true }).some(move => move.lan === result.stopped))
  assert.deepEqual(result.claim, { move: 'h8g8', reason: 'Правило 50 ходов' })
  assert.equal(result.baseline.length, 8)
  for (const [id, row] of result.baseline) assert.ok(row.match, 'Verification fingerprint changed for ' + id)
  await page.reload()
  await page.locator('.dashboard-header h1').waitFor()
  await page.getByRole('button', { name: 'Новая партия', exact: true }).click()
  const setup = page.getByRole('dialog', { name: 'Новая партия' })
  await setup.getByLabel('Управление сторонами').selectOption('versus')
  const ultimate = setup.getByRole('button', { name: 'Stockfish Ultimate · Победитель' })
  if (await ultimate.getAttribute('aria-pressed') === 'true') await setup.getByRole('button', { name: 'Обычный соперник' }).click()
  await setup.getByRole('button', { name: 'Конструктор характера', exact: true }).click()
  const editor = page.getByRole('dialog', { name: 'Конструктор характера' })
  const label = 'Тест характера ' + Date.now()
  await editor.getByLabel('Название характера').fill(label)
  await editor.getByLabel('Смешать поровну с характером').selectOption('Душитель')
  await editor.getByRole('button', { name: 'Сохранить характер' }).click()
  await setup.getByRole('button', { name: 'Выбрать характер · ' + label }).waitFor()
  await setup.getByRole('button', { name: 'Конструктор характера', exact: true }).click()
  await editor.getByRole('button', { name: 'Дублировать' }).click()
  await editor.getByLabel('Смешать поровну с характером').selectOption('Экспериментатор')
  await editor.getByRole('button', { name: 'Сохранить характер' }).click()
  const custom = await page.evaluate(async title => {
    const { flush } = await import('/src/core/store.ts')
    await flush()
    const rows = await window.__TAURI_INTERNALS__.invoke('read_workspace')
    return rows.personalities.filter(row => row.name === title || row.name === title + ' · копия')
  }, label)
  assert.equal(custom.length, 2)
  assert.notDeepEqual(custom[0].weights, custom[1].weights)

  await ultimate.click()
  await setup.getByLabel('Пресет Ultimate').selectOption('unlimited')
  await setup.getByRole('tab', { name: 'Время' }).click()
  await setup.getByRole('button', { name: 'Без времени', exact: true }).click()
  await setup.getByRole('tab', { name: 'Движок' }).click()
  await setup.getByRole('button', { name: 'Чёрные', exact: true }).click()
  await setup.getByRole('button', { name: 'Начать партию', exact: true }).click()
  await page.locator('.duel-identity').getByText('Победитель · Stockfish 19').waitFor()
  await page.getByText('Расчёт позиции', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Ход сейчас', exact: true }).click()
  await page.getByText('Ваш ход', { exact: true }).waitFor()
  console.log('Maximum UCI, mate, manual stop and eight verification fingerprints passed:', result.san, result.stopped)
  console.log('Character blending and duplication persisted. Ultimate Unlimited completed a game move through the UI.')
} finally { await browser.close() }

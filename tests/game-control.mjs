import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { chromium } from 'playwright-core'

const root = resolve('.downloads/game-control-1.6.1')
await mkdir(root, { recursive: true })
const dir = await mkdtemp(join(root, 'profile-'))
const fixture = join(dir, 'uci-engine.exe')
execFileSync('rustc', ['tests/fixtures/uci-engine.rs', '-o', fixture], { windowsHide: true })
const port = Number(process.env.CHESS_LAB_GAME_CONTROL_CDP ?? 9358)
const endpoint = 'http://127.0.0.1:' + port
const exe = resolve('src-tauri/target/debug/chess-lab.exe')
const sleep = ms => new Promise(done => setTimeout(done, ms))
let app, browser, page

async function open() {
  app = spawn(exe, [], { windowsHide: true, stdio: 'ignore', env: { ...process.env, CHESS_LAB_DEV_DATA: dir,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + port + ' --disable-background-networking' } })
  for (let i = 0; i < 120; i++) {
    const targets = await fetch(endpoint + '/json/list').then(r => r.json()).catch(() => [])
    if (targets.some(row => row.url.includes(':1420'))) break
    if (app.exitCode != null) throw Error('CHESS LAB завершился до запуска WebView2.')
    await sleep(125)
  }
  browser = await chromium.connectOverCDP(endpoint)
  page = browser.contexts()[0].pages().find(row => row.url().includes(':1420'))
  assert.ok(page)
  page.setDefaultTimeout(12000)
  await page.locator('.dashboard-header h1').waitFor()
}

async function close() {
  const result = once(app, 'exit')
  await page.getByRole('button', { name: 'Закрыть приложение', exact: true }).click()
  assert.equal((await result)[0], 0)
  await browser.close()
  browser = undefined
}

const dialog = () => page.getByRole('dialog', { name: 'Новая партия' })
const controls = () => page.getByRole('region', { name: 'Управление партией' })
const button = name => controls().getByRole('button', { name, exact: true })
const move = async uci => {
  for (const at of [uci.slice(0,2), uci.slice(2,4)]) await page.locator('.duel-board [data-square="' + at + '"]').click()
}
const snapshot = () => page.evaluate(async () => {
  const storePath = performance.getEntriesByType('resource').map(row => row.name).find(url => new URL(url).pathname === '/src/core/store.ts' && url.includes('?t=')) ?? '/src/core/store.ts'
  const { useLab } = await import(storePath)
  const { gameBoard } = await import('/src/core/game.ts')
  const state = useLab.getState()
  const game = state.games.find(row => row.id === state.active)
  return game && { ...game, fenNow: gameBoard(game).fen(), phase: state.gameEngineStages?.[game.id] }
})
async function until(predicate, label, maxMs = 12000) {
  const end = Date.now() + maxMs
  while (Date.now() < end) {
    const state = await snapshot()
    if (state && predicate(state)) return state
    await sleep(45)
  }
  throw Error('Ожидание: ' + label + '; ' + JSON.stringify(await snapshot()))
}
const line = game => game.plies.map(ply => ply.uci).join(' ')
const tab = label => dialog().getByRole('tab', { name: label, exact: true })
async function start({ engine, delay = 0, mode = 'versus' }) {
  await page.getByRole('button', { name: 'Новая партия', exact: true }).first().click()
  await dialog().getByLabel('Управление сторонами').selectOption(mode)
  if (mode !== 'manual') {
    if (mode === 'versus') {
      await dialog().getByRole('button', { name: 'Обычный соперник', exact: true }).click()
      await dialog().getByLabel('Подбор соперника').selectOption('manual')
      await dialog().getByLabel('Шахматный движок').selectOption(engine)
      // This fixture asserts an exact UCI line, so use the engine's own move selection.
      await dialog().getByLabel('Сложность', { exact: true }).selectOption('max')
    } else {
      await dialog().getByLabel('Движок за белых').selectOption(engine)
      await dialog().getByLabel('Движок за чёрных').selectOption(engine)
    }
  }
  await tab('Время').click()
  await dialog().getByRole('button', { name: '10 + 5', exact: true }).click()
  await dialog().getByLabel('Темп соперника').selectOption(delay ? 'custom' : 'instant')
  if (delay) {
    await dialog().getByLabel('Пауза от, мс').fill(String(delay))
    await dialog().getByLabel('Пауза до, мс').fill(String(delay))
  }
  await tab('Движок').click()
  await dialog().getByRole('button', { name: 'Белые', exact: true }).click()
  await dialog().getByRole('button', { name: 'Начать партию', exact: true }).click()
  await controls().waitFor()
}

const evidence = {}
try {
  await open()
  await page.evaluate(async exe => {
    const storePath = performance.getEntriesByType('resource').map(row => row.name).find(url => new URL(url).pathname === '/src/core/store.ts' && url.includes('?t=')) ?? '/src/core/store.ts'
    const { useLab, flush } = await import(storePath)
    const state = useLab.getState()
    for (const mode of ['normal', 'late']) state.put('engineEntries', {
      id: 'control-' + mode, name: 'Контроль ' + mode, adapter: 'uci', exe, disabled: false, oneShot: true, options: { 'Fixture mode': mode },
    })
    await flush()
  }, fixture)

  await page.getByRole('button', { name: 'Новая партия', exact: true }).first().click()
  await dialog().getByLabel('Шахматный движок').selectOption('stockfish')
  const elo = dialog().getByLabel('Целевой Elo', { exact: true })
  for (const value of [800, 950, 1200, 1750]) {
    await elo.fill(String(value))
    await elo.press('Enter')
    await dialog().getByText('Цель · ' + value + ' Elo', { exact: true }).waitFor()
  }
  await dialog().getByText('Установлено · UCI Elo 1750', { exact: true }).waitFor()
  const slider = dialog().getByLabel('Ползунок Elo · шаг 50')
  await slider.press('ArrowRight')
  assert.equal(await elo.inputValue(), '1800')
  await elo.fill('1750')
  await elo.press('Enter')
  await dialog().getByRole('button', { name: 'Белые', exact: true }).click()
  await dialog().getByRole('button', { name: 'Начать партию', exact: true }).click()
  await controls().waitFor()
  await move('e2e4')
  const native = await until(g => g.plies.length === 2, 'ответ Stockfish на уставке 1750')
  const diagnostics = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('engine_diagnostics'))
  const commands = diagnostics.log.filter(row => row.channel === 'game:' + native.id).map(row => row.message)
  assert.ok(commands.includes('setoption name UCI_Elo value 1750'))
  assert.ok(commands.includes('setoption name UCI_LimitStrength value true'))
  await page.getByRole('button', { name: 'Новая партия', exact: true }).first().click()
  await elo.fill('400')
  await elo.press('Enter')
  await dialog().getByLabel('Подбор соперника').selectOption('auto')
  await dialog().getByText(/Следующие конфигурации приблизительны/).waitFor()
  await dialog().getByText('Цель · 400 Elo', { exact: true }).first().waitFor()
  await elo.fill('800')
  await elo.press('Enter')
  await dialog().locator('.strength-card').first().waitFor()
  const approx = await dialog().getByText(/Следующие конфигурации приблизительны/).isVisible()
  assert.ok(await dialog().getByText('Цель · 800 Elo', { exact: true }).count())
  assert.ok(approx || (await dialog().getByText('Установлено · UCI Elo 800', { exact: true }).count()))
  evidence.elo = { manuallyChecked: [800, 950, 1200, 1750], exact: 'Stockfish UCI Elo 1750', auto400: 'approximate',
    auto800: approx ? 'approximate' : 'native' }
  await dialog().getByRole('button', { name: 'Начать партию', exact: true }).click()
  const picked = await until(g => g.config.targetElo === 800, 'автоматический выбор 800 Elo')
  assert.ok(!picked.config.engine.startsWith('control-'))
  evidence.elo.selected = picked.config.engine

  await start({ engine: 'control-normal' })
  await move('e2e4')
  const original = await until(g => line(g) === 'e2e4 e7e5', '1.e4 e5')
  await page.keyboard.press('ArrowLeft')
  await until(g => g.viewPly === 1, 'просмотр первого полухода')
  assert.equal(line(await snapshot()), 'e2e4 e7e5')
  await page.keyboard.press('ArrowRight')
  await button('Отменить полуход').click()
  const undo = await until(g => g.plies.length === 1 && g.paused, 'отмена полухода')
  assert.deepEqual(undo.clock, original.plies[0].clock)
  await button('Повторить полуход').click()
  const redo = await until(g => g.plies.length === 2 && g.paused, 'повтор полухода')
  assert.deepEqual(redo.clock, original.clock)
  await button('Отменить два полухода').click()
  const reset = await until(g => !g.plies.length && g.paused, 'отмена двух полуходов')
  assert.deepEqual(reset.clock, { w: 600000, b: 600000 })
  await button('Повторить полуход').click()
  await button('Повторить полуход').click()

  await button('Заменить ход ИИ').click()
  await until(g => g.manualTurn && line(g) === 'e2e4', 'перехват ответа чёрных')
  await move('c7c5')
  const changed = await until(g => line(g) === 'e2e4 c7c5', 'замена e5 на c5')
  assert.equal(changed.plies[1].source, 'override')
  assert.equal(changed.manualTurn, false)
  await move('g1f3')
  const continued = await until(g => g.plies.length === 4 && g.plies[3].source === 'engine', 'движок продолжил после замены')
  await button('Играть за обе стороны').click()
  await move('d2d4')
  await move('c5d4')
  const both = await until(g => g.manualBoth && g.plies.length === 6, 'ручная игра обоими цветами')
  assert.deepEqual(both.plies.slice(-2).map(ply => ply.source), ['override', 'override'])
  await button('Вернуть управление компьютеру').click()
  await until(g => !g.manualBoth, 'возврат управления')
  await page.locator('.duel-moves').getByRole('button').nth(3).click()
  await button('Заменить ход ИИ').click()
  const alternative = continued.plies[3].uci === 'e7e6' ? 'a7a6' : 'e7e6'
  await move(alternative)
  await page.getByRole('button', { name: 'Сохранить ветку и сыграть', exact: true }).click()
  const edited = await until(g => line(g) === 'e2e4 c7c5 g1f3 ' + alternative, 'замена более раннего ответа')
  assert.equal(edited.id, original.id)
  const archive = await page.evaluate(async id => {
    const storePath = performance.getEntriesByType('resource').map(row => row.name).find(url => new URL(url).pathname === '/src/core/store.ts' && url.includes('?t=')) ?? '/src/core/store.ts'
  const { useLab } = await import(storePath)
    return useLab.getState().games.find(row => row.parent?.id === id && row.title === 'Прежнее продолжение')
  }, edited.id)
  assert.equal(archive.parent.ply, 3)
  assert.equal(line(archive), line(continued) + ' d2d4 c5d4')
  await page.keyboard.press('ArrowLeft')
  await button('Создать ветку').click()
  const fork = await until(g => g.parent?.id === edited.id && g.id !== edited.id, 'отдельная ветка')
  assert.equal(line(fork), 'e2e4 c7c5 g1f3')
  assert.deepEqual(fork.clock, edited.plies[2].clock)
  await page.getByRole('tab', { name: 'Ветка · полуход 3' }).waitFor()
  const unchanged = await page.evaluate(async id => {
    const storePath = performance.getEntriesByType('resource').map(row => row.name).find(url => new URL(url).pathname === '/src/core/store.ts' && url.includes('?t=')) ?? '/src/core/store.ts'
  const { useLab } = await import(storePath)
    return useLab.getState().games.find(row => row.id === id)
  }, edited.id)
  assert.equal(line(unchanged), line(edited))
  evidence.undo = { original: line(original), edited: line(edited), archive: line(archive), initialClock: reset.clock }

  await start({ engine: 'control-late' })
  await move('e2e4')
  await page.getByText('Расчёт позиции', { exact: true }).waitFor()
  await button('Отменить полуход').click()
  await sleep(2550)
  const stoppedSearch = await snapshot()
  assert.equal(line(stoppedSearch), '')
  assert.equal(stoppedSearch.technicalFailure, undefined)
  assert.equal(stoppedSearch.paused, true)

  await start({ engine: 'control-normal', delay: 1700 })
  await move('e2e4')
  await page.getByText('Искусственная пауза', { exact: true }).waitFor()
  await button('Отменить полуход').click()
  await sleep(1900)
  assert.equal(line(await snapshot()), '')
  evidence.cancellation = ['search', 'delay']

  for (const size of [{ width: 1280, height: 720 }, { width: 1024, height: 768 }, { width: 820, height: 640 }]) {
    await page.setViewportSize(size)
    await controls().scrollIntoViewIfNeeded()
    const geometry = await controls().evaluate(node => ({ width: node.clientWidth, content: node.scrollWidth,
      buttons: [...node.querySelectorAll('button')].every(button => {
        const box = button.getBoundingClientRect()
        return box.x >= 0 && box.right <= innerWidth && box.height >= 28
      }) }))
    assert.equal(geometry.width, geometry.content)
    assert.equal(geometry.buttons, true)
  }
  evidence.viewports = ['1280×720', '1024×768', '820×640']
  await start({ mode: 'manual' })
  await move('e2e4')
  await move('e7e5')
  await page.keyboard.press('ArrowLeft')
  await button('Продолжить с этой позиции').click()
  await page.getByRole('button', { name: 'Продолжить без ветки', exact: true }).click()
  await until(g => line(g) === 'e2e4' && !g.paused, 'продолжение ручной партии из истории')
  await move('c7c5')
  await until(g => line(g) === 'e2e4 c7c5', 'новый ход в той же ручной партии')
  await start({ mode: 'engines', engine: 'control-late' })
  await button('Играть за обе стороны').click()
  await move('d2d4')
  await until(g => g.mode === 'engines' && g.manualBoth && line(g) === 'd2d4', 'перехват в режиме движок против движка')
  await button('Пауза партии').click()
  evidence.modes = ['versus', 'manual', 'engines']
  await close()
  await open()
  const restored = await page.evaluate(async id => {
    const state = await window.__TAURI_INTERNALS__.invoke('read_workspace')
    return { game: state.games.find(game => game.id === id), tab: state.desks[0].tabs.some(tab => tab.gameId === id) }
  }, edited.id)
  assert.equal(line(restored.game), line(edited))
  assert.equal(restored.game.intervened, true)
  assert.equal(restored.tab, true)
  evidence.reopened = line(restored.game)
  await close()
  await writeFile(join(dir, 'evidence.json'), JSON.stringify(evidence, null, 2))
  console.log(JSON.stringify(evidence, null, 2))
} finally {
  await browser?.close().catch(() => undefined)
  if (app?.exitCode === null) app.kill()
}

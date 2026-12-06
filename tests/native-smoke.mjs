import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { Chess } from 'chess.js'

const exe = resolve(process.argv[2] ?? 'release/portable/CHESS LAB.exe')
const downloads = resolve('.downloads/visual-1.1')
await mkdir(downloads, { recursive: true })
const processes = []
let browser
const errors = []

async function connect() {
  const port = 9328 + processes.length
  const endpoint = 'http://127.0.0.1:' + port
  const child = spawn(exe, [], {
    cwd: dirname(exe), stdio: 'ignore', windowsHide: true,
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + port + ' --disable-background-networking' },
  })
  processes.push(child)
  for (let retry = 0; retry < 100; retry++) {
    if (child.exitCode !== null) throw new Error('CHESS LAB exited before WebView2 started.')
    const up = await fetch(endpoint + '/json/version').catch(() => undefined)
    if (up?.ok) {
      browser = await chromium.connectOverCDP(endpoint, { timeout: 2200 }).catch(() => undefined)
      if (!browser) continue
      const context = browser.contexts()[0]
      await context.route('**/*', async route => {
        const hostname = new URL(route.request().url()).hostname
        await (['tauri.localhost', 'ipc.localhost'].includes(hostname) ? route.continue() : route.abort('internetdisconnected'))
      })
      const page = context.pages().find(page => page.url().includes('tauri.localhost')) ?? await context.waitForEvent('page', { timeout: 5000 })
      page.setDefaultTimeout(12000)
      page.on('pageerror', error => errors.push(error.message))
      page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()) })
      await page.reload()
      await page.locator('.dashboard-header h1').waitFor()
      return { page, child, endpoint }
    }
    await new Promise(done => setTimeout(done, 140))
  }
  throw new Error('WebView2 debug endpoint did not start.')
}

async function heading(page, text) {
  await page.getByRole('heading', { name: text, exact: true }).first().waitFor()
}
async function nav(page, text) {
  await page.locator('.sidebar').getByRole('button', { name: text, exact: true }).click()
}
async function step(page, uci) {
  for (const at of [uci.slice(0, 2), uci.slice(2, 4)]) await page.locator('[data-square="' + at + '"]').click()
  if (uci.length === 5) {
    const labels = { q: 'Ферзь', r: 'Ладья', b: 'Слон', n: 'Конь' }
    await page.getByRole('button', { name: labels[uci[4]], exact: true }).click()
  }
}
async function close(page, child, endpoint) {
  const exited = new Promise(done => child.once('exit', done))
  await page.getByRole('button', { name: 'Закрыть приложение' }).click().catch(error => {
    if (!error.message.includes('closed')) throw error
  })
  await Promise.race([exited, new Promise((_, fail) => setTimeout(() => fail(new Error('App close timed out.')), 8000))])
  await browser.close().catch(() => undefined)
  browser = undefined
  for (let retry = 0; retry < 25; retry++) {
    const response = await fetch(endpoint + '/json/version').catch(() => undefined)
    if (!response?.ok) break
    await new Promise(done => setTimeout(done, 160))
  }
}

try {
  let { page, child, endpoint } = await connect()
  await page.getByText('Задача дня', { exact: true }).waitFor()
  await page.keyboard.press('Control+k')
  await heading(page, 'Командная панель')
  await page.getByRole('searchbox', { name: 'Поиск команд' }).or(page.getByRole('textbox', { name: 'Поиск команд' })).fill('редактор')
  await page.keyboard.press('Enter')
  await heading(page, 'Редактор позиций')
  await nav(page, 'Обзор')
  await page.getByRole('button', { name: 'Справка', exact: true }).click()
  await page.getByText('2/2 движка доступны').waitFor()
  await page.getByRole('dialog').getByRole('button', { name: 'Закрыть', exact: true }).click()
  await page.screenshot({ path: resolve(downloads, 'native-dashboard.png') })
  await page.getByRole('button', { name: 'Новая партия', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Начать партию', exact: true }).click()
  await heading(page, 'Игра против движка')
  await step(page, 'e2e4')
  await page.getByText('Ваш ход', { exact: true }).waitFor({ timeout: 12000 })
  assert.equal(await page.locator('.moves-grid button').count(), 2)
  await page.getByRole('button', { name: 'Пауза', exact: true }).click()
  await page.getByText('Партия сохранена', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Отменить ход', exact: true }).click()
  assert.equal(await page.locator('.moves-grid button').count(), 0)
  await page.getByRole('button', { name: 'Повторить ход', exact: true }).click()
  assert.equal(await page.locator('.moves-grid button').count(), 2)
  await page.locator('main').evaluate(main => { main.scrollTop = 0 })
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  await page.screenshot({ path: resolve(downloads, 'native-game.png') })
  await page.getByRole('button', { name: 'Открыть анализ', exact: false }).click()
  await heading(page, 'Лаборатория анализа')
  await page.getByRole('button', { name: 'Разобрать партию' }).click()
  await heading(page, 'Оценка по ходам')
  await page.getByRole('button', { name: 'Сохранить линию в репертуар' }).click()
  await page.getByLabel('Название', { exact: true }).fill('Линия для проверки')
  await page.getByRole('button', { name: 'Сохранить вариант', exact: true }).click()
  console.log('Stockfish, board moves, clock pause, undo/redo, and full analysis: passed')
  await nav(page, 'Редактор')
  await page.getByRole('button', { name: 'Очистить', exact: true }).click()
  assert.equal(await page.getByRole('button', { name: 'Сохранить', exact: true }).isDisabled(), true)
  await page.getByRole('button', { name: 'Начальная позиция', exact: true }).click()
  await page.getByLabel('Имя позиции').fill('Проверка SQLite')
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await page.getByRole('button', { name: 'Проверка SQLite', exact: true }).waitFor()
  await nav(page, 'Дебюты')
  await page.getByRole('button', { name: 'Репертуар', exact: true }).last().click()
  await page.locator('.library-entry').filter({ hasText: 'Линия для проверки' }).waitFor()
  await page.getByRole('button', { name: 'Все', exact: true }).click()
  await page.getByPlaceholder('Название или ECO').fill('B90')
  await page.locator('.library-entry').first().waitFor()
  assert.ok((await page.locator('.library-entry').first().innerText()).includes('B90'))
  await page.getByRole('button', { name: 'Добавить в репертуар' }).click()
  await page.getByRole('button', { name: 'В репертуаре · убрать' }).waitFor()
  await nav(page, 'Тактика')
  const source = JSON.parse(await readFile('public/data/puzzles.json', 'utf8'))
  const tag = page.locator('.player-line small')
  await tag.waitFor()
  const id = (await tag.innerText()).split(' · ')[1]
  const selected = source.find(row => row.id === id)
  assert.ok(selected)
  const position = new Chess(selected.fen)
  const apply = uci => position.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })
  apply(selected.moves[0])
  for (let i = 1; i < selected.moves.length; i += 2) {
    await step(page, selected.moves[i])
    apply(selected.moves[i])
    if (selected.moves[i + 1]) apply(selected.moves[i + 1])
  }
  await page.getByText('Задача решена', { exact: true }).waitFor()
  await nav(page, 'Эндшпили')
  await heading(page, 'Тренировка эндшпилей')
  await step(page, 'e2e5')
  await page.getByText('Ваш ход', { exact: true }).waitFor()
  await nav(page, 'Тренер')
  await heading(page, 'Персональный тренер')
  await nav(page, 'Статистика')
  await heading(page, 'Статистика')
  await nav(page, 'История')
  await page.locator('.history-record').first().click()
  await page.getByLabel('Заметки', { exact: true }).fill('Проверка истории')
  await page.getByRole('button', { name: 'Сохранить заметки', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Закрыть', exact: true }).click()
  await nav(page, 'Настройки')
  await page.getByLabel('Имя', { exact: true }).fill('Тестовый профиль')
  console.log('Editor, opening repertoire, puzzle solution, endgame, archive, coach, statistics, and settings: passed')
  await close(page, child, endpoint)
  ;({ page, child, endpoint } = await connect())
  await page.getByText('С возвращением, Тестовый профиль', { exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Продолжить партию', exact: true }).count(), 1)
  await nav(page, 'Редактор')
  await page.getByRole('button', { name: 'Проверка SQLite', exact: true }).waitFor()
  await nav(page, 'Играть')
  assert.equal(await page.locator('.moves-grid button').count(), 2)
  await page.getByRole('button', { name: 'Новая партия', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: /Maia Chess/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Чёрные', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Начать партию', exact: true }).click()
  await page.getByText('Ваш ход', { exact: true }).waitFor({ timeout: 12000 })
  assert.equal(await page.locator('.moves-grid button').count(), 1)
  await close(page, child, endpoint)
  assert.deepEqual(errors.filter(error => !error.includes('ERR_INTERNET_DISCONNECTED')), [])
  console.log('SQLite restart persistence, Maia move, and app close: passed. External WebView requests were blocked.')
} finally {
  await browser?.close().catch(() => undefined)
  for (const child of processes) if (child.exitCode === null) child.kill()
}

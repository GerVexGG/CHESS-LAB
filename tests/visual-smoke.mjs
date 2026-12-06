import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const exe = resolve(process.argv[2])
const old = process.argv.includes('--before')
const output = resolve('.downloads/visual-1.1', old ? 'before' : 'after')
await mkdir(output, { recursive: true })
const port = old ? 9331 : 9332
const endpoint = 'http://127.0.0.1:' + port
const child = spawn(exe, [], { cwd: dirname(exe), windowsHide: true, stdio: 'ignore', env: {
  ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + port + ' --disable-background-networking',
} })
let browser
const observations = []
const pages = [
  ['home', 'Обзор'], ['game', 'Играть'], ['analysis', 'Анализ'], ['openings', 'Дебюты'], ['tactics', 'Тактика'],
  ['endgames', 'Эндшпили'], ['editor', 'Редактор'], ['coach', 'Тренер'], ['history', 'История'], ['stats', 'Статистика'],
  ['settings', 'Настройки'],
]
try {
  for (let retry = 0; retry < 65 && !browser; retry++) {
    if (child.exitCode !== null) throw new Error('App exited before inspection')
    const targets = await fetch(endpoint + '/json/list').then(response => response.json()).catch(() => [])
    if (targets.some(target => target.type === 'page' && target.url.includes('tauri.localhost'))) {
      browser = await chromium.connectOverCDP(endpoint, { timeout: 1400 }).catch(() => undefined)
    }
    if (!browser) await new Promise(done => setTimeout(done, 150))
  }
  assert.ok(browser, 'WebView2 debugging endpoint')
  const context = browser.contexts()[0]
  await context.route('**/*', route => ['tauri.localhost', 'ipc.localhost'].includes(new URL(route.request().url()).hostname)
    ? route.continue() : route.abort('internetdisconnected'))
  const page = context.pages().find(page => page.url().includes('tauri.localhost')) ?? context.pages()[0]
  assert.ok(page, 'Native WebView page')
  const cdp = await context.newCDPSession(page)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.reload()
  await page.locator('.dashboard-header h1').waitFor()
  async function size(width, height, factor) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: factor, mobile: false })
  }
  async function nav(name) {
    await page.locator('.sidebar').getByRole('button', { name, exact: true }).click()
    await page.locator('main').waitFor()
  }
  async function capture(name, board = false) {
    await page.locator('main').evaluate(main => { main.scrollTop = 0 })
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    if (board) await page.locator('.board-surface').first().waitFor()
    await page.waitForTimeout(305)
    const metrics = await page.evaluate(() => {
      const main = document.querySelector('main')
      const bounds = main.getBoundingClientRect()
      const controls = document.querySelector('.duel-board .board-nav')?.getBoundingClientRect()
      return { width: innerWidth, height: innerHeight, dpr: devicePixelRatio, horizontal: main.scrollWidth > main.clientWidth + 2,
        boardControlsVisible: controls ? controls.bottom <= bounds.bottom + 2 : undefined }
    })
    observations.push({ name, ...metrics })
    if (!old) {
      assert.equal(metrics.horizontal, false, name + ' horizontal overflow')
      if (name.startsWith('game-') || name === 'focus') assert.equal(metrics.boardControlsVisible, true, name + ' board navigation fits')
    }
    await page.screenshot({ path: resolve(output, name + '.png'), scale: 'css' })
  }
  await size(1366, 768, 1)
  await capture('home', !old)
  await page.getByRole('button', { name: 'Новая партия', exact: true }).click()
  await page.getByRole('dialog').waitFor()
  if (!old) {
    const startBox = await page.getByRole('dialog').getByRole('button', { name: 'Начать партию', exact: true }).boundingBox()
    assert.ok(startBox && startBox.y + startBox.height <= 768, 'Game setup action fits without scrolling')
  }
  await capture('setup')
  await page.getByRole('dialog').getByRole('button', { name: 'Начать партию', exact: true }).click()
  await page.getByRole('heading', { name: 'Игра против движка', exact: true }).waitFor()
  await capture('game', true)
  if (!old) {
    for (const [slug, label] of pages.slice(2)) {
      await nav(label)
      if (['openings', 'tactics'].includes(slug)) await page.locator('.board-surface').first().waitFor()
      await capture(slug, ['analysis','openings','tactics','endgames','editor'].includes(slug))
    }
    await page.getByRole('button', { name: 'Оформление', exact: true }).click()
    await capture('appearance')
    await page.getByRole('button', { name: 'Ivory', exact: true }).click()
    await capture('ivory')
    await page.getByRole('button', { name: 'Midnight', exact: true }).click()
    await page.getByRole('button', { name: 'Доска и фигуры', exact: true }).click()
    await page.getByRole('button', { name: 'neo', exact: true }).click()
    await capture('boards-pieces')
    await page.getByRole('button', { name: 'classic', exact: true }).click()
    await page.locator('.sidebar').getByRole('button', { name: 'Справка', exact: true }).click()
    await capture('help')
    await page.getByRole('dialog').getByRole('button', { name: 'Закрыть', exact: true }).click()
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    await page.keyboard.press('Control+k')
    await page.getByRole('dialog', { name: 'Командная панель' }).waitFor()
    await capture('commands')
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    for (const [width, height, factor] of [[1280, 720, 1], [1366, 768, 1], [1536, 864, 1.25], [1920, 1080, 1], [1280, 720, 1.5], [2560, 1440, 1]]) {
      await size(width, height, factor)
      await nav('Обзор')
      await capture('home-' + width + '-' + factor, true)
      await nav('Играть')
      await capture('game-' + width + '-' + factor, true)
    }
    await size(1366, 768, 1)
    await page.getByRole('button', { name: 'Концентрация', exact: true }).click()
    await page.locator('.concentration').waitFor()
    await capture('focus', true)
    await page.getByRole('button', { name: 'Выйти из концентрации', exact: true }).click()
    await page.locator('.concentration').waitFor({ state: 'detached' })
    await cdp.send('Performance.enable')
    const getTaskTime = async () => (await cdp.send('Performance.getMetrics')).metrics.find(metric => metric.name === 'TaskDuration')?.value
    const taskStart = await getTaskTime()
    await page.waitForTimeout(1000)
    const taskEnd = await getTaskTime()
    const timing = await page.evaluate(async () => {
      const frames = []
      let previous = performance.now()
      for (let i = 0; i < 90; i++) {
        const now = await new Promise(requestAnimationFrame)
        frames.push(now - previous)
        previous = now
        if (i === 15 || i === 42) document.querySelector('[aria-label="Перевернуть доску"]')?.click()
      }
      frames.shift()
      const sorted = [...frames].sort((a, b) => a - b)
      return { fps: +(1000 * frames.length / frames.reduce((a, b) => a + b, 0)).toFixed(1), p95Ms: sorted[Math.floor(.95 * (sorted.length - 1))] }
    })
    const performance = { ...timing, taskSecondsIdle: taskEnd - taskStart }
    console.log(performance)
    await writeFile(resolve(output, 'measurements.json'), JSON.stringify({ observations, performance }, null, 2))
    assert.deepEqual(errors, [])
    console.log(observations.filter(row => row.boardControlsVisible === false))
  }
  await page.locator('.titlebar').getByRole('button', { name: 'Закрыть приложение' }).click().catch(() => undefined)
} finally {
  await browser?.close().catch(() => undefined)
  if (child.exitCode === null) child.kill()
}

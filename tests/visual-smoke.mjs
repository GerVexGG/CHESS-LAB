import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { promisify } from 'node:util'
import { chromium } from 'playwright-core'

const exe = resolve(process.argv[2])
const old = process.argv.includes('--before')
const output = resolve(old ? '.downloads/visual-1.1/before' : '.downloads/visual-1.2')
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
  ['import', 'Импорт'], ['compare', 'Сравнение'], ['settings', 'Настройки'],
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
  await page.locator('.dashboard-header h1').waitFor().catch(async error => {
    console.error('Startup:', (await page.locator('body').innerText({ timeout: 2500 }).catch(() => '')).slice(0, 600), errors)
    throw error
  })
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
    if (!old && name.startsWith('compare')) {
      await page.locator('.compare-side').first().getByRole('button', { name: 'В конец', exact: true }).click()
      for (const score of await page.locator('.compare-caption .tag').all()) await score.filter({ hasText: /[+-]?\d+\.\d+|#-?\d+/ }).waitFor({ timeout: 5000 })
    }
    await page.waitForTimeout(305)
    const metrics = await page.evaluate(() => {
      const main = document.querySelector('main')
      const bounds = main.getBoundingClientRect()
      const controls = [...main.querySelectorAll('.board-column .board-nav,.compare-side .board-nav,.import-preview .board-nav')].map(node => node.getBoundingClientRect())
      return { width: innerWidth, height: innerHeight, dpr: devicePixelRatio, horizontal: main.scrollWidth > main.clientWidth + 2,
        vertical: main.scrollHeight > main.clientHeight + 2,
        boardControlsVisible: controls.length ? controls.every(box => box.bottom <= bounds.bottom + 2) : undefined }
    })
    observations.push({ name, ...metrics })
    if (!old) {
      assert.equal(metrics.horizontal, false, name + ' horizontal overflow')
      if (/^(game|focus|analysis|openings|tactics|endgames|editor|compare|import)/.test(name)) {
        assert.equal(metrics.vertical, false, name + ' page vertical overflow')
        if (board && !name.includes('overview')) assert.equal(metrics.boardControlsVisible, true, name + ' board navigation fits')
      }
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
    async function importArchive() {
      await nav('Импорт')
      await page.getByLabel('PGN, FEN или ходы').fill('[Event "Итальянская партия"]\n[White "Иванов"]\n[Black "Смирнов"]\n[WhiteElo "1620"]\n[BlackElo "1680"]\n[TimeControl "600+5"]\n\n1.e4 e5 2.Nf3 Nc6 3.Bc4 1-0\n\n[Event "Ферзевый гамбит"]\n[White "Петров"]\n[Black "Орлов"]\n\n1.d4 d5 2.c4 e6 1/2-1/2')
      await page.getByRole('button', { name: 'Разобрать текст' }).click()
      await page.getByRole('button', { name: 'Сохранить все' }).click()
      await page.getByRole('button', { name: 'Следующий полуход' }).click()
    }
    await importArchive()
    await capture('import', true)
    for (const [slug, label] of pages.slice(2)) {
      if (slug === 'import') continue
      await nav(label)
      if (slug === 'openings') {
        await page.locator('.opening-card').first().waitFor()
        await capture('openings-overview')
        await page.getByPlaceholder('Название или ECO').fill('Итальянская')
        await page.locator('.opening-card').first().click()
      }
      await capture(slug, ['analysis','openings','tactics','endgames','editor','compare'].includes(slug))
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
    await size(1280, 720, 1)
    for (const pieces of ['classic', 'modern', 'neo', 'royal', 'minimal']) {
      await nav('Настройки')
      await page.getByRole('button', { name: 'Доска и фигуры', exact: true }).click()
      await page.getByRole('button', { name: pieces, exact: true }).click()
      await nav('Редактор')
      const palette = page.locator('.editor-palette')
      assert.equal(await palette.locator('.piece-row button').count(), 12)
      assert.equal(await palette.locator('.piece-row button').evaluateAll(nodes => nodes.every(node => {
        const rect = node.getBoundingClientRect(), piece = node.firstElementChild?.getBoundingClientRect()
        return rect.width > 0 && (!piece || piece.width <= rect.width && piece.height <= rect.height)
      })), true, pieces + ' palette icons fit the controls')
      await capture('editor-pieces-' + pieces, true)
    }
    await nav('Настройки')
    await page.getByRole('button', { name: 'Доска и фигуры', exact: true }).click()
    await page.getByRole('button', { name: 'classic', exact: true }).click()
    await page.getByRole('button', { name: 'Оформление', exact: true }).click()
    await page.getByLabel('Масштаб интерфейса', { exact: false }).fill('125')
    await nav('Редактор')
    await capture('editor-scale-125', true)
    await nav('Играть')
    await capture('game-scale-125', true)
    await nav('Настройки')
    await page.getByRole('button', { name: 'Оформление', exact: true }).click()
    await page.getByLabel('Масштаб интерфейса', { exact: false }).fill('100')
    for (const [width, height, factor] of [[1280, 720, 1], [1366, 768, 1], [1536, 864, 1.25], [1920, 1080, 1], [1280, 720, 1.5], [2560, 1440, 1]]) {
      await size(width, height, factor)
      await nav('Обзор')
      await capture('home-' + width + '-' + factor, true)
      await nav('Играть')
      await capture('game-' + width + '-' + factor, true)
      if (factor === 1 && [1280, 1920, 2560].includes(width)) for (const [slug, label] of pages.filter(([name]) => ['analysis','openings','tactics','endgames','editor','compare'].includes(name))) {
        await nav(label)
        if (slug === 'openings') await page.locator('.opening-card').first().click()
        await capture(slug + '-' + width, true)
      }
    }
    await size(1366, 768, 1)
    await nav('Играть')
    await page.getByRole('button', { name: 'Концентрация', exact: true }).click()
    await page.locator('.concentration').waitFor()
    await capture('focus', true)
    await page.getByRole('button', { name: 'Выйти из концентрации', exact: true }).click()
    await page.locator('.concentration').waitFor({ state: 'detached' })
    await cdp.send('Performance.enable')
    const system = await browser.newBrowserCDPSession()
    const processCPU = async () => (await system.send('SystemInfo.getProcessInfo')).processInfo
      .filter(row => row.type === 'renderer' || row.type === 'browser' || row.type === 'GPU')
      .reduce((sum, row) => sum + row.cpuTime, 0)
    const getTaskTime = async () => (await cdp.send('Performance.getMetrics')).metrics.find(metric => metric.name === 'TaskDuration')?.value
    const processStart = await processCPU()
    const taskStart = await getTaskTime()
    await page.waitForTimeout(1500)
    const taskEnd = await getTaskTime()
    const processEnd = await processCPU()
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
    await nav('Настройки')
    await page.getByRole('button', { name: 'Оформление', exact: true }).click()
    await page.getByLabel('Фон рабочего пространства').selectOption('animated')
    await nav('Играть')
    await page.locator('.backdrop-animated').waitFor()
    const gpuIds = (await system.send('SystemInfo.getProcessInfo')).processInfo.filter(row => row.type.toLowerCase() === 'gpu')
      .map(row => row.id).filter(Number.isSafeInteger)
    let animatedGpuSample = null
    if (gpuIds.length) {
      const script = "$rx = '^pid_(" + gpuIds.join('|') + ")_'; " +
        "$sample = Get-CimInstance -ClassName Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine | " +
        "Where-Object {$_.Name -match $rx}; if ($sample) { $sample | Measure-Object -Property UtilizationPercentage -Maximum | ConvertTo-Json -Compress }"
      const output = await promisify(execFile)('powershell.exe', ['-NoProfile', '-Command', script], { windowsHide: true, timeout: 9000 }).catch(() => null)
      if (output?.stdout.trim()) {
        const summary = JSON.parse(output.stdout)
        animatedGpuSample = { counters: summary.Count, highestEnginePercent: summary.Maximum }
      }
    }
    await capture('game-animated', true)
    const performance = { ...timing, idleSampleMs: 1500, taskSecondsIdle: taskEnd - taskStart,
      webviewCpuSecondsIdle: processEnd - processStart, animatedGpuSample }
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

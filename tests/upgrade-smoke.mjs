import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { chromium } from 'playwright-core'

// Run against a portable staging folder containing a copy of the previous release database.
const exe = resolve(process.argv[2])
const endpoint = 'http://127.0.0.1:9334'
const processHandle = spawn(exe, [], { cwd: dirname(exe), windowsHide: true, stdio: 'ignore', env: {
  ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9334 --disable-background-networking',
} })
let browser
try {
  for (let attempt = 0; attempt < 60 && !browser; attempt++) {
    if (processHandle.exitCode !== null) throw new Error('Application exited before compatibility check')
    const targets = await fetch(endpoint + '/json/list').then(response => response.json()).catch(() => [])
    if (targets.some(target => target.type === 'page' && target.url.includes('tauri.localhost'))) {
      browser = await chromium.connectOverCDP(endpoint, { timeout: 1200 }).catch(() => undefined)
    }
    if (!browser) await new Promise(resolve => setTimeout(resolve, 140))
  }
  assert.ok(browser)
  const context = browser.contexts()[0]
  const page = context.pages().find(p => p.url().includes('tauri.localhost')) ?? context.pages()[0]
  assert.ok(page)
  page.setDefaultTimeout(10000)
  await page.reload()
  await page.locator('.dashboard-header h1').waitFor().catch(async error => {
    console.error('Startup:', (await page.locator('body').innerText({ timeout: 2500 }).catch(() => '')).slice(0, 600))
    throw error
  })
  assert.equal(await page.getByText('С возвращением, Тестовый профиль', { exact: true }).count(), 0)
  await page.getByRole('button', { name: 'Продолжить партию', exact: true }).click()
  await page.locator('.moves-grid button').first().waitFor()
  await page.locator('.sidebar').getByRole('button', { name: 'Редактор', exact: true }).click()
  await page.getByRole('tab', { name: 'Сохранённые' }).click()
  await page.getByRole('button', { name: 'Проверка SQLite', exact: true }).waitFor()
  await page.locator('.sidebar').getByRole('button', { name: 'Настройки', exact: true }).click()
  assert.equal(await page.getByLabel('Имя', { exact: true }).count(), 0)
  await page.getByRole('button', { name: 'Оформление', exact: true }).click()
  await page.getByRole('button', { name: 'Aurora', exact: true }).click()
  await page.locator('.theme-Aurora').waitFor()
  const exited = new Promise(done => processHandle.once('exit', done))
  await page.locator('.titlebar').getByRole('button', { name: 'Закрыть приложение' }).click().catch(() => undefined)
  const timeout = setTimeout(() => processHandle.kill(), 8500)
  await exited
  clearTimeout(timeout)
  assert.equal(processHandle.exitCode, 0)
  console.log('Saved game and position opened from the previous database. New theme preference saved.')
} finally {
  await browser?.close().catch(() => undefined)
  if (processHandle.exitCode === null) processHandle.kill()
}

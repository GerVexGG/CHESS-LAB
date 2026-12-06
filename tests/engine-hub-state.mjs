import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const endpoint = 'http://127.0.0.1:' + (process.env.CHESS_LAB_CDP ?? '9340')
const browser = await chromium.connectOverCDP(endpoint)
try {
  const page = browser.contexts()[0].pages().find(page => page.url().includes(':1420'))
  assert.ok(page, 'Development WebView')
  await page.locator('.dashboard-header h1').waitFor({ timeout: 15000 })
  const nav = label => page.locator('.sidebar').getByRole('button', { name: label, exact: true }).click()
  if (process.argv.includes('--legacy')) {
    await page.getByRole('tab', { name: 'Тестовая ветка' }).click()
    await page.locator('.duel-moves button').getByText(/d4/).first().waitFor()
    await nav('Редактор')
    await page.getByRole('tab', { name: 'Сохранённые' }).click()
    await page.getByRole('button', { name: 'Проверка SQLite', exact: true }).waitFor()
    console.log('A 1.2 game tab, move history and saved position reopened')
  } else {
    await nav('Движки')
    await page.locator('.engine-card').filter({ hasText: 'Berserk 14' }).click()
    await page.locator('.engine-detail').getByText(/Легальные ответы/).waitFor()
    await nav('Играть')
    await page.getByRole('button', { name: 'Новая партия', exact: true }).click()
    await page.getByRole('dialog').getByRole('tab', { name: 'Пресеты' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Проверка пресета 1.3', exact: true }).first().waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    await page.getByRole('tab', { name: 'Ветка · другой соперник', exact: true }).first().click()
    await page.locator('.duel-player').getByText('Maia Chess', { exact: true }).waitFor()
    assert.equal(await page.locator('.duel-moves button').count(), 6)
    console.log('Engine diagnostics, preset and independent branch restored after relaunch')
  }
  await page.getByRole('button', { name: 'Закрыть приложение', exact: true }).click().catch(() => undefined)
} finally {
  await browser.close().catch(() => undefined)
}

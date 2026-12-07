import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.connectOverCDP('http://127.0.0.1:' + (process.env.CHESS_LAB_CDP ?? '9340'))
const page = browser.contexts()[0].pages().find(tab => tab.url().includes(':1420'))
assert.ok(page)
try {
  await page.reload()
  await page.locator('.sidebar').getByRole('button', { name: 'Движки', exact: true }).click()
  await page.getByRole('button', { name: 'Библиотека', exact: true }).click()
  await page.locator('.engine-card').filter({ hasText: 'Weiss' }).click()
  const version = page.getByLabel('Установленная версия', { exact: true })
  await version.selectOption('v1.4')
  await page.getByRole('heading', { name: 'Weiss 1.4', exact: true }).waitFor()
  await page.reload()
  await page.locator('.sidebar').getByRole('button', { name: 'Движки', exact: true }).click()
  await page.locator('.engine-card').filter({ hasText: 'Weiss' }).click()
  assert.equal(await version.inputValue(), 'v1.4')
  await version.selectOption('v2.0')
  await page.getByRole('heading', { name: 'Weiss 2.0', exact: true }).waitFor()
  const rowCount = await page.locator('.engine-card').filter({ hasText: 'Weiss' }).count()
  assert.equal(rowCount, 1)
  console.log('Verified rollback to Weiss 1.4, persisted selection and upgrade to Weiss 2.0')
} finally {
  await browser.close()
}

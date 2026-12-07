import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.connectOverCDP('http://127.0.0.1:' + (process.env.CHESS_LAB_CDP ?? '9340'))
const page = browser.contexts()[0].pages().find(tab => tab.url().includes(':1420'))
assert.ok(page)
const button = name => page.getByRole('button', { name, exact: true })
const tab = name => page.getByRole('tab', { name, exact: true })
const navigation = name => page.locator('.sidebar').getByRole('button', { name, exact: true }).click()
try {
  await page.reload()
  await page.locator('.dashboard-header').waitFor()
  await navigation('Соперники')
  await tab('Калибровка силы').click()
  await page.getByRole('heading', { name: 'Новая серия калибровки силы' }).waitFor()
  await page.getByLabel('Проверяемый движок').selectOption('stockfish')
  await page.getByLabel('Цель калибровки').selectOption('1400')
  await page.getByLabel('Проверяемый характер').selectOption('Агрессор')
  await button('Добавить конфигурацию в серию').click()
  await page.getByLabel('Цель калибровки').selectOption('800')
  await page.getByLabel('Проверяемый характер').selectOption('Защитник')
  await button('Добавить конфигурацию в серию').click()
  await page.getByLabel('Лимит полуходов').fill('20')
  await page.getByLabel('Лимит глубины').fill('10')
  await page.getByLabel('Лимит хода, мс').fill('160')
  await button('Создать очередь').click()
  await page.getByText(/По правилам 0 · предел ходов 0 · технические сбои 0/).waitFor()
  await button('Запустить турнир').click()
  await page.getByText(/В процессе ·/).waitFor()
  await button('Пауза турнира').click()
  await page.getByText(/Пауза ·/).waitFor()
  await button('Продолжить турнир').click()
  await page.getByText(/Завершён · 8\/8/).waitFor({ timeout: 60000 })
  const totals = await page.getByText(/По правилам \d+ · предел ходов \d+ · технические сбои \d+/).textContent()
  const [, natural, limit, errors] = totals.match(/По правилам (\d+) · предел ходов (\d+) · технические сбои (\d+)/)
  assert.equal(Number(natural) + Number(limit), 8)
  assert.equal(Number(errors), 0)
  assert.ok(Number(limit) > 0)
  assert.equal(await page.getByText(/индекс пока не определён/).count(), 2)
  await page.evaluate(() => {
    window.exportsForTest = []
    const create = URL.createObjectURL
    URL.createObjectURL = function (blob) {
      window.exportsForTest.push(blob.text())
      return create.call(this, blob)
    }
    const click = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      if (!this.download) click.call(this)
    }
  })
  await button('Экспорт измерений JSON').click()
  await button('Экспорт PGN').click()
  const [json, pgn] = await page.evaluate(() => Promise.all(window.exportsForTest))
  assert.equal(JSON.parse(json).measures.length, 2)
  assert.match(pgn, /\[Termination "Ничья по лимиту полуходов турнира"\]/)
  assert.match(pgn, /\[Result "\*"\]/)
  await tab('Матрица характеров').click()
  await page.getByRole('heading', { name: 'Совместимость характеров' }).waitFor()
  assert.equal(await page.getByRole('row').count(), 23)
  await page.getByLabel('Движок в матрице').selectOption('rodent')
  await page.getByText('Нативная поддержка', { exact: true }).first().waitFor()
  assert.equal(await page.getByText('Нативная поддержка', { exact: true }).count(), 7)
  await page.getByLabel('Движок в матрице').selectOption('')
  assert.ok(await page.getByRole('row').count() >= 35)
  console.log('Calibration UI saved a two-configuration series, paused/resumed, and displayed the compatibility matrix.', { natural, limit, errors })
} finally { await browser.close() }

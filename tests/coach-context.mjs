import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.connectOverCDP('http://127.0.0.1:' + (process.env.CHESS_LAB_CDP ?? '9340'))
const page = browser.contexts()[0].pages().find(row => row.url().includes(':1420'))
assert.ok(page)
const native = await browser.contexts()[0].newCDPSession(page)
let closeA
let closeB
try {
  await page.reload()
  await page.locator('.sideBar nav, .sidebar nav').first().waitFor()
  const minimize = page.getByRole('button', { name: 'Свернуть тренера' })
  if (await minimize.isVisible()) await minimize.click()
  const games = await page.evaluate(async () => {
    const { useLab } = await import('/src/core/store.ts')
    const { newGame, defaultConfig, moveGame } = await import('/src/core/game.ts')
    const state = useLab.getState()
    state.patchSettings({ llm: { ...state.settings[0].llm, url: 'http://127.0.0.1:11434', provider: 'ai', keepAlive: 0 } })
    const setup = { ...defaultConfig, minutes: 0 }
    const a = moveGame({ ...newGame(setup), paused: false, mode: 'manual', title: 'Снимок A' }, 'e2e4')
    const b = moveGame({ ...newGame(setup), paused: false, mode: 'manual', title: 'Снимок B' }, 'd2d4')
    state.runGame(a); state.runGame(b)
    state.focusTab(a.id)
    return [a.id, b.id]
  })
  closeA = games[0]; closeB = games[1]
  await page.locator('main').getByRole('button', { name: 'ИИ-тренер', exact: true }).click()
  const drawer = page.locator('aside.coach-drawer')
  await drawer.getByRole('textbox', { name: 'Вопрос тренеру' }).fill('Почему чёрным важно развивать фигуры?')
  await drawer.getByRole('button', { name: 'Спросить', exact: true }).click()
  await drawer.getByText('Генерация объяснения', { exact: true }).waitFor()
  await page.getByRole('tab', { name: 'Снимок B', exact: true }).click()
  await drawer.getByText(/Снимок B · полуход 1/).waitFor()
  await page.evaluate(async id => {
    const { useLab } = await import('/src/core/store.ts')
    const { moveGame } = await import('/src/core/game.ts')
    const state = useLab.getState()
    state.updateGame(moveGame({ ...state.games.find(game => game.id === id), paused: false }, 'd7d5'))
  }, closeB)
  await drawer.getByText(/Снимок B · полуход 2/).waitFor()
  await page.getByRole('tab', { name: 'Снимок A', exact: true }).click()
  await drawer.locator('.coach-message.assistant').getByText(/полуход 1/).waitFor({ timeout: 95000 })
  const outcome = await page.evaluate(async ids => {
    const { useLab } = await import('/src/core/store.ts')
    const state = useLab.getState()
    return { answer: state.coachChats.find(chat => chat.scope === ids[0]).messages.at(-1).context,
      other: state.games.find(game => game.id === ids[1]).plies.map(ply => ply.uci) }
  }, games)
  assert.deepEqual(outcome.answer.moves, ['e2e4'])
  assert.deepEqual(outcome.other, ['d2d4', 'd7d5'])
  for (const [width, height] of [[1280, 720], [1920, 1080], [2560, 1440]]) {
    await native.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    const box = await drawer.boundingBox()
    assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= width + 1 && box.y + box.height <= height + 1)
    await page.screenshot({ path: '.downloads/coach-1.4/context-' + width + '.png' })
  }
  console.log('Position snapshots survive game changes during real streaming, drawer checked at all three resolutions')
} finally {
  await native.send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
  if (closeA && closeB) await page.evaluate(async ids => {
    const { useLab, flush } = await import('/src/core/store.ts')
    const state = useLab.getState()
    for (const id of ids) state.removeTab(id)
    state.patchSettings({ llm: { ...state.settings[0].llm, provider: 'smart' } })
    await flush()
  }, [closeA, closeB]).catch(() => undefined)
  await browser.close()
}

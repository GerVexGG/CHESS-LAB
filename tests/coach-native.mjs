import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const browser = await chromium.connectOverCDP('http://127.0.0.1:' + (process.env.CHESS_LAB_CDP ?? '9340'))
const page = browser.contexts()[0].pages().find(tab => tab.url().includes(':1420'))
assert.ok(page)
const evidence = '.downloads/coach-1.4'
const button = name => page.getByRole('button', { name, exact: true })
const nav = name => page.locator('.sidebar').getByRole('button', { name, exact: true }).click()
const assistant = page.locator('.coach-message.assistant')
const ask = async question => {
  await page.getByRole('textbox', { name: 'Вопрос тренеру' }).fill(question)
  await button('Спросить').click()
}
const configure = value => page.evaluate(async value => {
  const { useLab, flush } = await import('/src/core/store.ts')
  const state = useLab.getState()
  state.patchSettings({ llm: { ...state.settings[0].llm, ...value } })
  await flush()
}, value)

try {
  await mkdir(evidence, { recursive: true })
  await page.route('**/*', route => ['127.0.0.1', 'localhost', 'ipc.localhost'].includes(new URL(route.request().url()).hostname)
    ? route.continue() : route.abort())
  await page.reload()
  await nav('ИИ-тренер')
  await configure({ url: 'http://127.0.0.1:1', provider: 'smart' })
  await button('Новый диалог').click()
  await ask('Какие здесь угрозы?')
  await assistant.last().getByText(/Smart Coach/).waitFor()
  const initialSnapshot = await assistant.last().locator('small').first().textContent()
  assert.ok(await assistant.last().locator('.coach-line').count())
  await assistant.last().locator('.coach-line').first().click()
  const preview = page.getByRole('dialog', { name: 'Предпросмотр варианта' })
  await preview.getByRole('button', { name: 'Новая вкладка анализа' }).waitFor()
  await page.screenshot({ path: evidence + '/coach-preview.png' })
  await preview.getByRole('button', { name: 'Новая вкладка анализа' }).click()
  await nav('ИИ-тренер')
  await assistant.last().getByRole('button', { name: 'Объяснить подробнее с ИИ' }).click()
  await assistant.nth(1).getByText(/Ollama недоступна для ответа/).waitFor({ timeout: 10000 })
  const snapshot = await assistant.last().locator('small').first().textContent()
  assert.equal(snapshot?.match(/полуход \d+/)?.[0], initialSnapshot?.match(/полуход \d+/)?.[0])
  await button('Hybrid').click()
  await ask('Какие угрозы есть в позиции?')
  await assistant.nth(2).getByText(/Smart Coach/).waitFor()

  await configure({ url: 'http://127.0.0.1:11434', provider: 'ai', keepAlive: 0, showThinking: false })
  await ask('Какая основная идея развития фигур в этой позиции?')
  await page.locator('.coach-stream').getByText('Генерация объяснения').waitFor()
  await button('Отменить генерацию').click()
  await page.locator('.coach-stream').waitFor({ state: 'hidden' })
  assert.equal(await assistant.count(), 3)
  await ask('Как начать развивать фигуры?')
  await page.locator('.coach-stream').getByText('Генерация объяснения').waitFor()
  await assistant.nth(3).waitFor({ timeout: 95000 })
  const realReply = await assistant.last().innerText()
  assert.match(realReply, /AI Coach|Ответ модели отклонён проверкой/)
  const accepted = await page.evaluate(async () => {
    const { useLab } = await import('/src/core/store.ts')
    const { emptyContext } = await import('/src/core/chess-facts.ts')
    const { runCoach } = await import('/src/core/coach-run.ts')
    const settings = useLab.getState().settings[0].llm
    const answer = await runCoach({ context: emptyContext, question: 'Объясни словами, зачем развивать фигуры. Ходы и числа не нужны.',
      mode: 'quick', history: [], settings, token: crypto.randomUUID(), signal: new AbortController().signal,
      stage() {}, progress() {} })
    return { provider: answer.provider, warning: answer.warnings }
  })
  assert.equal(accepted.provider, 'model', JSON.stringify(accepted))
  await page.screenshot({ path: evidence + '/dual-coach.png' })
  await page.reload()
  await nav('ИИ-тренер')
  const persisted = await page.evaluate(async () => {
    const { useLab } = await import('/src/core/store.ts')
    return useLab.getState().coachChats.some(chat => chat.messages.some(message => message.role === 'user' &&
      message.text === 'Как начать развивать фигуры?') && chat.messages.filter(message => message.role === 'assistant').length === 4)
  })
  assert.ok(persisted, 'Dialogue and snapshots persisted in SQLite across reload')

  await nav('Движки')
  await button('Ресурсы и хранилище').click()
  await page.getByText('Свободно', { exact: false }).waitFor({ timeout: 20000 })
  await button('Проверить целостность').click()
  await page.getByText('Контрольные суммы совпадают').first().waitFor({ timeout: 20000 })
  await page.screenshot({ path: evidence + '/storage.png' })
  await button('Каталог').click()
  await page.getByText('RubiChess · 20240817', { exact: true }).waitFor()
  await button('Ollama').click()
  await button('Проверить подключение').click()
  await page.getByRole('status').filter({ hasText: 'Ollama доступна' }).waitFor()
  console.log('Smart offline, AI fallback, Hybrid, real stream, cancellation, SQLite, storage and catalog verified')
  console.log(realReply.split('\n')[0])
} finally {
  await configure({ url: 'http://127.0.0.1:11434', provider: 'smart', keepAlive: 0 }).catch(() => undefined)
  await browser.close()
}

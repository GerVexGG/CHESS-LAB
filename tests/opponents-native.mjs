import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { Chess } from 'chess.js'

const endpoint = 'http://127.0.0.1:' + (process.env.CHESS_LAB_CDP ?? '9340')
const browser = await chromium.connectOverCDP(endpoint)
const page = browser.contexts()[0].pages().find(tab => tab.url().includes(':1420'))
assert.ok(page)
const dir = '.downloads/opponents-1.5'
await mkdir(dir, { recursive: true })
const nav = label => page.locator('.sidebar').getByRole('button', { name: label, exact: true }).click()
const button = label => page.getByRole('button', { name: label, exact: true })
const tab = label => page.getByRole('tab', { name: label, exact: true })
const field = label => page.getByLabel(label, { exact: true })
const evidence = {}
const started = Date.now()
const title = 'Профиль проверки ' + started
const pgn = (white, black, moves) => `[Event "Model sample"]
[White "${white}"]
[Black "${black}"]
[Date "2026.12.01"]
[TimeControl "600+5"]
[Result "*"]

${moves} *
`
try {
  await page.context().route('**/*', route => ['127.0.0.1', 'localhost', 'ipc.localhost'].includes(new URL(route.request().url()).hostname)
    ? route.continue() : route.abort('internetdisconnected'))
  await page.reload()
  await nav('Соперники')
  await page.getByRole('heading', { name: 'Лаборатория соперников', exact: true }).waitFor()
  await button('Новый соперник').click()
  await field('Название соперника').fill(title)
  await page.getByRole('button', { name: /Выбрать характер/ }).click()
  await page.getByRole('dialog', { name: 'Характер соперника' }).getByRole('button', { name: /^Стратег/ }).click()
  await button('Сохранить соперника').click()
  await tab('Все соперники').click()
  await page.getByRole('heading', { name: title, exact: true }).waitFor()
  await page.screenshot({ path: dir + '/catalog.png' })
  const profileCard = () => page.locator('.lab-opponent-card').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
  await profileCard().getByRole('button', { name: 'Играть', exact: true }).click()
  await button('Начать партию с профилем').click()
  const startGameIds = () => page.evaluate(async name => {
    const { useLab } = await import('/src/core/store.ts')
    return useLab.getState().games.filter(row => row.config.opponent?.name === name).map(row => ({ id: row.id, style: row.config.profile }))
  }, title)
  const firstGame = (await startGameIds())[0]
  await button('Соперник').click()
  await page.getByRole('button', { name: /Выбрать характер/ }).click()
  await page.getByRole('dialog', { name: 'Характер соперника' }).getByRole('button', { name: /^Агрессор/ }).click()
  await button('Применить').click()
  assert.equal((await startGameIds())[0].style, 'Агрессор')
  await nav('Соперники')
  await profileCard().getByRole('button', { name: 'Играть', exact: true }).click()
  await button('Начать партию с профилем').click()
  const games = await startGameIds()
  assert.ok(games.find(row => row.id === firstGame.id && row.style === 'Агрессор'))
  assert.ok(games.find(row => row.id !== firstGame.id && row.style === 'Стратег'))
  evidence.profiles = games

  await nav('Соперники')
  await tab('Имитации игроков').click()
  await field('Файлы PGN').setInputFiles([
    { name: 'white.pgn', mimeType: 'text/plain', buffer: Buffer.from(pgn('Alpha', 'Beta', '1.e4 {[%clk 0:09:58]} e5 2.Nf3 Nc6 3.Bc4 Bc5')) },
    { name: 'black.pgn', mimeType: 'text/plain', buffer: Buffer.from(pgn('Gamma', 'Alpha', '1.d4 d5 {[%clk 0:10:02]} 2.c4 e6 3.Nc3 Nf6')) },
  ])
  await field('Шахматист').selectOption('Alpha')
  await button('Извлечь стиль').click()
  await page.getByText(/Alpha · 2 партий/).waitFor()
  await page.getByText(/Малая выборка/).waitFor()
  await button('Создать имитацию').click()
  await field('Название соперника').fill('Имитация Alpha')
  await button('Сохранить соперника').click()
  await tab('Имитации игроков').click()
  await field('Файлы PGN').setInputFiles({ name: 'other.pgn', mimeType: 'text/plain',
    buffer: Buffer.from(pgn('Delta', 'Alpha', '1.c4 e5 2.Nc3 Nf6 3.g3 d5')) })
  await field('Шахматист').selectOption('Delta')
  await button('Извлечь стиль').click()
  await page.getByText(/Delta · 1 партий/).waitFor()
  await page.screenshot({ path: dir + '/imitation.png' })
  await button('Создать имитацию').click()
  await button('Сохранить соперника').click()
  evidence.samples = await page.evaluate(async at => {
    const { useLab } = await import('/src/core/store.ts')
    return useLab.getState().opponents.filter(row => row.updated >= at && ['Alpha','Delta'].includes(row.sample?.label)).map(row => ({
      player: row.sample.label, count: row.sample.games, size: Object.keys(row.sample.book).length, quality: row.sample.quality,
    }))
  }, started)
  assert.equal(evidence.samples.length, 2)
  assert.notEqual(evidence.samples[0].count, evidence.samples[1].count)

  await nav('Анализ')
  await tab('Позиция').click()
  await button('Двойная оценка').click()
  await page.locator('.human-evaluation').first().waitFor({ timeout: 30000 })
  await page.locator('.human-evaluation').getByText(/% по модели/).first().waitFor()
  await page.screenshot({ path: dir + '/human-evaluation.png' })
  const distribution = await page.evaluate(async () => {
    const { START, replay } = await import('/src/core/chess.ts')
    const { humanPolicy } = await import('/src/core/human-moves.ts')
    const moves = ['e2e4']
    const board = replay(START, moves)
    return humanPolicy('human-analysis', board, { fen: START, moves, elo: 1500, timeMs: 250 })
  })
  assert.equal(distribution.length, new Chess().moves().length)
  assert.ok(Math.abs(distribution.reduce((sum, row) => sum + row.probability, 0) - 1) < 1e-5)
  evidence.distribution = distribution

  await nav('Соперники')
  await tab('Все соперники').click()
  await page.getByText('Скрыть соперника до конца партии', { exact: true }).click()
  await button('Случайный соперник').click()
  await page.getByRole('dialog', { name: 'Скрытый соперник' }).waitFor()
  await button('Начать партию с профилем').click()
  await button('Раскрыть соперника').waitFor()
  assert.ok(await page.locator('.duel-identity').getByText('Скрытый соперник').isVisible())
  await button('Раскрыть соперника').click()
  assert.equal(await page.locator('.duel-identity').getByText('Скрытый соперник').count(), 0)
  evidence.hidden = true

  await nav('Соперники')
  await button('Практика').click()
  await field('Фора').selectOption('r')
  await button('Начать партию с профилем').click()
  await page.getByText('Тренировка с форой', { exact: true }).waitFor()
  evidence.odds = await page.evaluate(async () => {
    const { useLab } = await import('/src/core/store.ts')
    const state = useLab.getState()
    const game = state.games.find(row => row.id === state.active)
    return [game.training.kind, game.unrated, game.fen.split(' ')[2]]
  })
  assert.deepEqual(evidence.odds, ['odds', true, 'KQk'])

  await nav('Соперники')
  await button('Практика').click()
  await field('Режим партии').selectOption('swindle')
  await button('Начать партию с профилем').click()
  await page.getByText(/Спасение позиции · Партия продолжается/).waitFor()
  const [fen, startCp] = await page.evaluate(async () => {
    const { useLab } = await import('/src/core/store.ts')
    const state = useLab.getState(), game = state.games.find(row => row.id === state.active)
    return [game.fen, game.training.startCp]
  })
  assert.ok(startCp <= -130)
  const firstMove = new Chess(fen).moves({ verbose: true })[0].lan
  for (const square of [firstMove.slice(0,2), firstMove.slice(2,4)]) await page.locator('.duel-board [data-square="' + square + '"]').click()
  await page.locator('.duel-moves button').nth(1).waitFor({ timeout: 30000 })
  evidence.swindle = await page.evaluate(async () => {
    const { useLab } = await import('/src/core/store.ts')
    const state = useLab.getState(), game = state.games.find(row => row.id === state.active)
    return { cp: game.training.startCp, reply: game.plies[1].decision }
  })
  assert.ok(['human','guard'].includes(evidence.swindle.reply?.source))
  await nav('Соперники')
  await button('Практика').click()
  await field('Режим партии').selectOption('convert')
  await button('Начать партию с профилем').click()
  await page.getByText(/Реализация преимущества · Партия продолжается/).waitFor()

  await nav('Соперники')
  await tab('Турниры').click()
  await field('Название турнира').fill('Матч 1.5 ' + Date.now())
  await page.locator('.opponent-picker').getByLabel('Тактик', { exact: true }).check()
  await page.locator('.opponent-picker').getByLabel('Позиционный игрок', { exact: true }).check()
  await field('Лимит полуходов').fill('8')
  await field('Лимит хода, мс').fill('120')
  await button('Создать очередь').click()
  await button('Запустить турнир').click()
  const measureRounds = () => page.evaluate(async () => {
    const { useLab, flush } = await import('/src/core/store.ts')
    await flush()
    const row = useLab.getState().tournaments[0]
    return { id: row.id, status: row.status, games: row.rounds.map(round => ({
      moves: round.game?.plies.length ?? 0, fen: round.fen, winner: round.game?.outcome?.winner ?? null, error: round.error,
    })) }
  })
  await page.waitForFunction(async () => {
    const { useLab } = await import('/src/core/store.ts')
    return useLab.getState().tournaments[0]?.rounds.some(row => row.game?.plies.length)
  })
  await button('Остановить турнир').click()
  const stopped = await measureRounds()
  assert.equal(stopped.status, 'stopped')
  await page.reload()
  await nav('Соперники')
  await tab('Турниры').click()
  assert.deepEqual(await measureRounds(), stopped)
  await button('Продолжить турнир').click()
  await page.getByText(/Завершён · 2\/2/).waitFor({ timeout: 45000 })
  evidence.tournament = await measureRounds()
  assert.equal(evidence.tournament.games[0].fen, evidence.tournament.games[1].fen)
  assert.ok(evidence.tournament.games.every(round => round.moves === 8))
  await button('Экспорт PGN').waitFor()
  await page.screenshot({ path: dir + '/tournament.png' })

  const smart = await page.evaluate(async () => {
    const { useLab } = await import('/src/core/store.ts')
    const { emptyContext } = await import('/src/core/chess-facts.ts')
    const { runCoach } = await import('/src/core/coach-run.ts')
    return runCoach({ context: emptyContext, question: 'Насколько естественен ход Nf3 по Maia?', mode: 'analysis', history: [],
      settings: { ...useLab.getState().settings[0].llm, provider: 'smart', url: 'http://127.0.0.1:1' },
      token: crypto.randomUUID(), signal: new AbortController().signal, progress() {}, stage() {} })
  })
  assert.equal(smart.provider, 'smart')
  assert.ok(smart.candidates.some(row => row.maiaRank && row.maiaProbability != null))
  evidence.smart = { provider: smart.provider, candidates: smart.candidates.map(row => [row.san[0], row.maiaRank, row.maiaProbability]) }
  console.log('Profile isolation, in-game style, two PGN models, Maia, dual score, masked opponent, odds, saved tournament and offline Smart Coach passed')
} finally {
  await writeFile(dir + '/native.json', JSON.stringify(evidence, null, 2))
  await browser.close()
}

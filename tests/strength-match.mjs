import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const endpoint = 'http://127.0.0.1:' + (process.env.CHESS_LAB_CDP ?? '9340')
const browser = await chromium.connectOverCDP(endpoint)
const page = browser.contexts()[0].pages().find(row => row.url().includes(':1420'))
assert.ok(page)
page.setDefaultTimeout(20000)
const button = name => page.getByRole('button', { name, exact: true })
async function until(check, timeout) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await check()) return
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw Error('Очередь не достигла ожидаемого состояния.')
}

try {
  await page.reload()
  await page.locator('.dashboard-header h1').waitFor()
  const name = 'Нативная проверка характера ' + Date.now()
  await page.evaluate(async name => {
    const { useLab } = await import('/src/core/store.ts')
    const { makeOpponent } = await import('/src/core/opponents.ts')
    useLab.getState().put('opponents', makeOpponent(name, 'aggressive', {
      engine: 'stockfish', targetElo: 1750, elo: 1750, profile: 'Агрессор',
      repertoire: 'any', diversity: 0, maxLoss: 90,
    }))
  }, name)
  await page.locator('.sidebar').getByRole('button', { name: 'Соперники', exact: true }).click()
  await page.getByRole('tab', { name: 'Турниры', exact: true }).click()
  await page.getByLabel('Название турнира').fill(name)
  await page.getByLabel('Формат', { exact: true }).selectOption('character')
  await page.getByLabel('Пар со сменой цвета').fill('4')
  await page.getByLabel('Лимит глубины').fill('4')
  await page.getByLabel('Лимит хода, мс').fill('45')
  await page.getByLabel('Лимит полуходов').fill('240')
  await page.getByRole('checkbox', { name, exact: true }).check()
  await button('Создать очередь').click()
  await page.getByText('Сохранённые профили силы', { exact: true }).click()
  assert.equal(await page.getByText(/Stockfish 19 · UCI Elo 1750/).count(), 2)
  const progress = async () => page.evaluate(async name => {
    const { useLab } = await import('/src/core/store.ts')
    return useLab.getState().tournaments.find(row => row.title === name)
  }, name)
  await button('Запустить турнир').click()
  await until(async () => (await progress())?.rounds[0].game?.plies.length >= 4, 20000)
  await button('Пауза турнира').click()
  const paused = await progress()
  assert.equal(paused.status, 'paused')
  const prefix = paused.rounds[0].game.plies.map(ply => ply.uci)
  await button('Продолжить турнир').click()
  await until(async () => (await progress())?.status === 'done', 180000)
  const tournament = await progress()
  assert.deepEqual(tournament.rounds[0].game.plies.slice(0, prefix.length).map(ply => ply.uci), prefix)
  assert.equal(tournament.strengthProfiles.length, 2)
  assert.equal(new Set(tournament.rounds.map(round => round.fen)).size, 4)
  for (let i = 0; i < tournament.rounds.length; i += 2) {
    const [a,b] = tournament.rounds.slice(i, i + 2)
    assert.equal(a.fen, b.fen)
    assert.equal(a.white, b.black)
    assert.equal(a.black, b.white)
  }
  const scores = await page.evaluate(async matches => {
    const { tournamentTable } = await import('/src/core/opponent-lab.ts')
    const { flush } = await import('/src/core/store.ts')
    await flush()
    return tournamentTable(matches)
  }, tournament)
  assert.ok(scores.every(row => row.internal == null), 'A four-pair pilot must not publish an internal rating.')
  const styles = tournament.rounds.flatMap(row => row.game.plies).filter(ply => ply.decision?.source === 'style').length
  assert.ok(styles > 0, 'The match must exercise the move-selection policy.')
  const evidence = { tournament, scores, styles }
  await mkdir('.downloads/game-control-1.6.1', { recursive: true })
  await writeFile('.downloads/game-control-1.6.1/strength-match.json', JSON.stringify(evidence, null, 2))
  console.log(JSON.stringify({ games: tournament.rounds.map(round => ({ plies: round.game.plies.length, outcome: round.game.outcome })),
    scores: scores.map(({ profile: _profile, ...row }) => row), styles }, null, 2))
} finally { await browser.close() }

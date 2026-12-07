import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.connectOverCDP('http://127.0.0.1:' + (process.env.CHESS_LAB_CDP ?? '9340'))
const page = browser.contexts()[0].pages().find(tab => tab.url().includes(':1420'))
assert.ok(page)
try {
  await page.reload()
  await page.locator('.dashboard-header h1').waitFor()
  const evidence = await page.evaluate(async () => {
    const { opponentMove } = await import('/src/core/engine.ts')
    const { newGame, moveGame } = await import('/src/core/game.ts')
    const { makeOpponent, prepareOpponent } = await import('/src/core/opponents.ts')
    const { positionKey } = await import('/src/core/opening-book.ts')
    const { START, replay } = await import('/src/core/chess.ts')
    const { useLab, getEngineEntries } = await import('/src/core/store.ts')
    const state = useLab.getState()
    const first = positionKey(replay(START))
    const second = positionKey(replay(START, ['e2e4']))
    const profile = makeOpponent('PGN book check')
    profile.policy.book = { [first]: [{ uci: 'e2e4', count: 2 }, { uci: 'd2d4', count: 2 }],
      [second]: [{ uci: 'c7c5', count: 4 }] }
    for (const color of ['w','b']) profile.policy.repertoire[color].mode = 'archive'
    const config = prepareOpponent(profile, profile.config, { games: [], reviews: [], entries: getEngineEntries(state) })
    const start = { ...newGame({ ...config, minutes: 0, depth: 6, think: 100 }), paused: false }
    const key = profile.id + '|' + first
    state.put('bookVisits', { id: key, times: 6, moves: { e2e4: 6 } })
    const random = Math.random
    let repeated, black, off
    try {
      Math.random = () => .3
      repeated = await opponentMove(start)
      black = await opponentMove(moveGame(start, 'e2e4'))
      off = await opponentMove(moveGame(start, 'c2c4'))
    } finally {
      Math.random = random
      state.remove('bookVisits', key)
    }
    return { repeated, black, off, key }
  })
  assert.equal(evidence.repeated.key, evidence.key)
  assert.equal(evidence.repeated.uci, 'd2d4', JSON.stringify(evidence))
  assert.equal(evidence.repeated.decision.source, 'book')
  assert.equal(evidence.black.uci, 'c7c5')
  assert.equal(evidence.off.book.kind, 'out')
  assert.match(evidence.off.uci, /^[a-h][1-8][a-h][1-8][qrbn]?$/)
  console.log('Opponent-specific anti-repeat, independent color books and off-book fallback verified')
} finally { await browser.close() }

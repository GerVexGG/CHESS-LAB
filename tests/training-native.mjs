import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { Chess } from 'chess.js'
import { chromium } from 'playwright-core'

const profile = process.env.CHESS_LAB_DEV_DATA
assert.ok(profile, 'Use only an isolated profile started through npm run desktop')
const endpoint = 'http://127.0.0.1:' + (process.env.CHESS_LAB_CDP ?? '9340')
const sleep = ms => new Promise(done => setTimeout(done, ms))
let app, browser, page
const evidence = {}

// Playwright's waitForFunction resolves immediately for async predicates, so
// poll explicitly through page.evaluate, which awaits asynchronous callbacks.
async function waitFor(predicate, arg, timeout = 30000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (await page.evaluate(predicate, arg)) return
    await sleep(150)
  }
  throw new Error('Условие не выполнено за ' + timeout + ' мс')
}

async function attach() {
  for (let i = 0; i < 80; i++) {
    const targets = await fetch(endpoint + '/json/list').then(r => r.json()).catch(() => [])
    if (targets.some(row => row.url.includes(':1420'))) break
    await sleep(200)
  }
  browser = await chromium.connectOverCDP(endpoint)
  page = browser.contexts()[0].pages().find(row => row.url().includes(':1420'))
  assert.ok(page)
  await page.locator('.dashboard-header h1').waitFor()
  await waitFor(async () => {
    const { useLab } = await import('/src/core/store.ts')
    return useLab.getState().ready && useLab.getState().engines[0]
  })
}

const button = name => page.getByRole('button', { name, exact: true })
const nav = name => page.locator('.sidebar').getByRole('button', { name, exact: true }).click()
const section = name => page.locator('.training-sections').getByRole('button', { name, exact: true }).click()
const move = async (board, uci) => {
  for (const square of [uci.slice(0, 2), uci.slice(2, 4)]) await page.locator(board + ' [data-square="' + square + '"]').click()
}

try {
  await attach()
  const gameId = await page.evaluate(async () => {
    const { useLab } = await import('/src/core/store.ts')
    const { newGame, defaultConfig } = await import('/src/core/game.ts')
    const game = newGame({ ...defaultConfig, max: true, repertoire: '', pace: { mode: 'instant' } })
    useLab.getState().runGame({ ...game, mode: 'versus', title: 'Windows Training Intelligence' })
    return game.id
  })
  await button('Продолжить партию').click()
  await move('.duel-board', 'f2f3')
  await waitFor(async id => {
    const { useLab } = await import('/src/core/store.ts')
    return useLab.getState().games.find(row => row.id === id)?.plies.length === 2
  }, gameId)
  await button('Сдаться').click()
  await page.getByRole('dialog', { name: 'Сдаться?' }).getByRole('button', { name: /Подтвердить|Сдаться/ }).click()
  evidence.played = await page.evaluate(async id => {
    const { useLab, analyse } = await import('/src/core/store.ts')
    const game = useLab.getState().games.find(row => row.id === id)
    analyse(game.fen, game.plies.map(ply => ply.uci), 0, game.id)
    return { outcome: game.outcome, plies: game.plies.map(ply => ply.uci) }
  }, gameId)
  assert.ok(evidence.played.outcome)
  await button('Разобрать партию').click()
  await waitFor(async id => {
    const { useLab } = await import('/src/core/store.ts')
    return Boolean(useLab.getState().reviews.find(row => row.id === id))
  }, gameId)
  const review = await page.evaluate(async id => {
    const { useLab } = await import('/src/core/store.ts')
    return useLab.getState().reviews.find(row => row.id === id)
  }, gameId)
  assert.ok(review.moves[0].loss >= 50)
  assert.ok(review.moves[0].bestLine.length)
  await nav('Обучение')
  await section('Мои ошибки')
  const error = page.locator('.error-list .error-row').filter({ hasText: 'Windows Training Intelligence' }).filter({ hasText: 'f3' })
  await error.getByRole('button', { name: 'Создать упражнение' }).click()
  const exercise = await page.evaluate(async id => {
    const { useLab } = await import('/src/core/store.ts')
    return useLab.getState().exercises.find(row => row.source.id === id)
  }, gameId)
  assert.ok(exercise.moves.length)
  evidence.exercise = { primary: exercise.moves[0], alternatives: exercise.alternatives, loss: review.moves[0].loss }

  await section('Сегодня')
  await page.getByLabel('Длительность').selectOption('30')
  await button('Сохранить план').click()
  const planId = await page.getByLabel('Сохранённое занятие').inputValue()
  assert.ok(planId)
  const plan = await page.evaluate(async id => {
    const { useLab } = await import('/src/core/store.ts')
    return useLab.getState().studyPlans.find(row => row.id === id)
  }, planId)
  assert.equal(plan.segments.reduce((total, step) => total + step.minutes, 0), 30)
  assert.ok(plan.segments.some(step => step.kind === 'review'))
  assert.ok(plan.segments.some(step => step.kind === 'errors'))

  await page.getByRole('button', { name: /^Повторить 1 карточ/ }).click()
  await page.getByText('Найдите лучший ход', { exact: true }).waitFor()
  const alt = await page.evaluate(async exercise => {
    const { engineSearch } = await import('/src/core/engine.ts')
    const { objectiveLoss } = await import('/src/core/human-moves.ts')
    const result = await engineSearch('exercise', { fen: exercise.fen, depth: 16, timeMs: 750, multiPv: 4 })
    const best = result.lines[0]
    return result.lines.filter(line => line.mate === best.mate && objectiveLoss(best, line) <= 50)
      .find(line => line.pv[0] !== exercise.moves[0])?.pv[0]
  }, exercise)
  assert.ok(alt, 'Stockfish must confirm an alternative within the same budget')
  await move('.practice-workspace', alt)
  await page.getByText('Верно! Найдено равноценное сильное продолжение.', { exact: true }).waitFor()
  await button('Далее').click()
  await section('Карта навыков')
  await page.getByText('Упражнений из партий решено: 1 из 1', { exact: true }).waitFor()
  evidence.exercise.accepted = alt

  const cards = async () => page.evaluate(async exerciseId => {
    const { useLab, flush } = await import('/src/core/store.ts')
    await flush()
    const state = useLab.getState()
    return { exercise: state.exercises.find(row => row.id === exerciseId), card: state.srs.find(row => row.refId === exerciseId) }
  }, exercise.id)
  const before = await cards()
  assert.equal(before.card.reps, 1)
  assert.ok(before.card.due > Date.now())
  assert.equal(before.exercise.attempts[0].success, true)

  const vitePort = new URL(page.url()).port
  await button('Закрыть приложение').click()
  await browser.close()
  browser = undefined
  for (let i = 0; i < 40; i++) {
    if (!(await fetch(endpoint + '/json/list').then(r => r.ok).catch(() => false))) break
    await sleep(150)
  }
  if (!(await fetch('http://127.0.0.1:' + vitePort).then(r => r.ok).catch(() => false))) {
    throw Error('Vite exited with Tauri; keep Vite serving the app for the relaunch test')
  }
  app = spawn(resolve('src-tauri/target/debug/chess-lab.exe'), [], { windowsHide: true, stdio: 'ignore',
    env: { ...process.env, CHESS_LAB_DEV_DATA: profile,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + new URL(endpoint).port + ' --disable-background-networking' } })
  await attach()
  assert.deepEqual(await cards(), before)
  await nav('Обучение')
  assert.ok(await page.evaluate(async id => {
    const { useLab } = await import('/src/core/store.ts')
    return Boolean(useLab.getState().studyPlans.find(plan => plan.id === id))
  }, planId), 'План занятия должен сохраняться после перезапуска')
  await page.evaluate(async id => {
    const { useLab } = await import('/src/core/store.ts')
    const state = useLab.getState()
    const card = state.srs.find(row => row.refId === id)
    state.put('srs', { ...card, due: Date.now() - 1000 })
  }, exercise.id)
  await page.getByRole('button', { name: /^Повторить 1 карточ/ }).click()
  await move('.practice-workspace', exercise.moves[0])
  await button('Далее').click()
  const after = await cards()
  assert.equal(after.card.reps, 2)
  assert.ok(after.card.state.stability > before.card.state.stability, 'FSRS-5 same-day repetition')
  evidence.repetition = { first: before.card.state, afterRestart: after.card.state, reps: after.card.reps }

  await nav('Дебюты')
  const custom = await page.evaluate(async () => {
    const { useLab } = await import('/src/core/store.ts')
    const { fenKey, replay, START } = await import('/src/core/chess.ts')
    const id = crypto.randomUUID()
    const moves = ['e2e4', 'e7e5', 'g1f3']
    useLab.getState().put('customOpenings', { id, custom: true, eco: '—', moves, name: 'Windows Native Repertoire', key: fenKey(replay(START, moves).fen()) })
    return id
  })
  await page.getByPlaceholder('Название или ECO').fill('Windows Native Repertoire')
  await page.getByText('Windows Native Repertoire', { exact: true }).first().click()
  await button('Добавить в репертуар').click()
  await button('Тренировка по памяти').click()
  await move('.opening-content', 'e2e4')
  await page.locator('.opening-content [data-square="e5"] [data-piece]').waitFor()
  await move('.opening-content', 'g1f3')
  await page.getByText('Вариант воспроизведён.', { exact: true }).waitFor()
  evidence.opening = await page.evaluate(async id => {
    const { useLab } = await import('/src/core/store.ts')
    return useLab.getState().openings.find(row => row.id === id)
  }, custom)
  assert.equal(evidence.opening.successes, 1)

  await nav('Эндшпили')
  for (const [lesson, first] of [['twoBishops', 'a1b2'], ['bishopKnight', 'a1b2']]) {
    await page.getByLabel('Упражнение').selectOption(lesson)
    const data = await page.evaluate(async id => {
      const { endgameLessons } = await import('/src/features/Training.tsx')
      return endgameLessons.find(row => row.id === id)
    }, lesson)
    assert.ok(!new Chess(data.fen).isInsufficientMaterial())
    await move('.endgame-workspace', first)
    await page.getByText('Ход Stockfish', { exact: true }).waitFor()
    await page.getByText('Ваш ход', { exact: true }).waitFor()
  }

  await page.evaluate(async syzygy => {
    const { useLab } = await import('/src/core/store.ts')
    useLab.getState().patchSettings({ syzygy })
  }, resolve('.downloads/strength-1.6.2/syzygy'))
  await page.getByLabel('Упражнение').selectOption('queen')
  for (let i = 0; i < 25; i++) {
    if (await page.getByText('Цель достигнута', { exact: true }).isVisible()) break
    const moveToPlay = await page.evaluate(async () => {
      const { engineSearch } = await import('/src/core/engine.ts')
      const rows = []
      for (let rank = 8; rank > 0; rank--) {
        let placement = '', empty = 0
        for (const file of 'abcdefgh') {
          const square = file + rank
          const piece = document.querySelector('.endgame-workspace [data-square="' + square + '"] [data-piece]')?.dataset.piece
          if (!piece) { empty++; continue }
          if (empty) { placement += empty; empty = 0 }
          placement += piece[0] === 'w' ? piece[1].toUpperCase() : piece[1].toLowerCase()
        }
        rows.push(placement + (empty || ''))
      }
      const result = await engineSearch('exercise', { fen: rows.join('/') + ' w - - 0 1', depth: 21, timeMs: 500, multiPv: 1 })
      return result.bestMove
    })
    assert.ok(moveToPlay)
    await move('.endgame-workspace', moveToPlay)
    await page.getByText(/^(Ваш ход|Цель достигнута)$/, { exact: true }).waitFor()
  }
  await page.getByText('Цель достигнута', { exact: true }).waitFor()
  const completed = await page.evaluate(async () => {
    const { useLab, flush } = await import('/src/core/store.ts')
    await flush()
    return useLab.getState().endgames.find(row => row.lesson === 'queen' && row.success)
  })
  assert.ok(completed)
  evidence.endgames = { responses: ['twoBishops', 'bishopKnight'], completed: completed.lesson }
  console.log(JSON.stringify(evidence, null, 2))
} finally {
  if (page && app?.exitCode == null && app) {
    const exited = once(app, 'exit')
    await button('Закрыть приложение').click().catch(() => app.kill())
    await exited
  }
  await browser?.close()
}

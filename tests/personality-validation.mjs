import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const browser = await chromium.connectOverCDP('http://127.0.0.1:' + (process.env.CHESS_LAB_CDP ?? '9340'))
const page = browser.contexts()[0].pages().find(row => row.url().includes(':1420'))
assert.ok(page)
const root = '.downloads/strength-1.6.2'
await mkdir(root, { recursive: true })
const probe = process.argv[2] === 'games' ? 'games' : 'positions'
const baseline = ['stockfish','maia3','rodent','patricia','leela','simplex','gambitfruit']
const engines = new Set((process.env.CHESS_LAB_PERSONALITY_ENGINES ?? baseline.join(',')).split(','))
const path = process.env.CHESS_LAB_PERSONALITY_FILE ?? root + '/personality-' + probe + '.json'
const results = (await readFile(path, 'utf8').then(JSON.parse).catch(() => [])).filter(row => !row.error)

async function exercise(engine, list, suite, budget) {
  return page.evaluate(async ({ engine, list, suite, budget, probe }) => {
    const { defaultConfig, newGame, moveGame, gameBoard } = await import('/src/core/game.ts')
    const { opponentMove } = await import('/src/core/engine.ts')
    const { personalityFeatures } = await import('/src/core/personalities.ts')
    const { inspectPosition } = await import('/src/core/position-report.ts')
    const { replay } = await import('/src/core/chess.ts')
    const [depth, think] = budget
    const empty = { ...defaultConfig, depth, think, threads: 1, hash: 32, minutes: 0, player: 'b',
      repertoire: 'any', policy: 'balanced', diversity: 0, targetElo: 1600, elo: 1600 }
    const channel = 'tournament:' + crypto.randomUUID()
    const limits = { threads: 5, memory: 768, parallel: 3, idleSeconds: 30 }
    const report = []
    function metrics(board, uci, decision) {
      const index = Math.max(0, decision?.considered?.findIndex(row => row.uci === uci) ?? 0)
      const before = inspectPosition(board)
      const after = inspectPosition(replay(board.fen(), [uci]))
      const side = board.turn() === 'w' ? 'white' : 'black'
      const own = after[side], old = before[side]
      return { ...personalityFeatures(board, uci, { index, probability: decision?.considered?.[index]?.probability }),
        center: own.centerControl.length - old.centerControl.length,
        isolated: own.isolated.length - old.isolated.length, passed: own.passed.length - old.passed.length,
        endgameTransition: Number(before.phase !== 'Эндшпиль' && after.phase === 'Эндшпиль') }
    }
    for (const [index, name] of list.entries()) {
      const fen = suite[index % suite.length]
      const entries = []
      try {
        if (probe === 'positions') {
          for (const fen of suite) {
            const game = newGame({ ...empty, engine, profile: name }, fen)
            const move = await opponentMove(game, channel, false, false, () => false, () => true, false, { limits })
            if (!move.uci) throw Error('No legal result')
            const board = gameBoard(game)
            if (!board.moves({ verbose: true }).some(row => row.lan === move.uci)) throw Error('Illegal ' + move.uci)
            entries.push({ fen, move: move.uci, method: move.decision?.personalityMethod, baseline: move.decision?.baselineMove,
              auxiliary: move.decision?.auxiliary, features: metrics(board, move.uci, move.decision) })
          }
          report.push({ engine, name, budget, entries })
          continue
        }
        for (const styledColor of think > 400 ? ['w','b'] : [index % 2 ? 'b' : 'w']) {
          const side = style => ({ ...empty, engine, profile: style ? name : 'Базовая политика' })
          let game = { ...newGame(side(styledColor === 'w'), fen), mode: 'engines', blackConfig: side(styledColor === 'b'),
            paused: false, anchor: Date.now() }
          const moves = []
          while (!game.outcome && game.plies.length < 72) {
            const board = gameBoard(game)
            const move = await opponentMove(game, channel, false, false, () => false, () => true, false, { limits })
            if (!move.uci) throw Error('No legal result')
            const entry = { side: board.turn(), uci: move.uci, method: move.decision?.personalityMethod,
              baseline: move.decision?.baselineMove, features: metrics(board, move.uci, move.decision) }
            const next = moveGame(game, move.uci)
            if (next.plies.length !== game.plies.length + 1) throw Error('Illegal move ' + move.uci)
            moves.push(entry)
            game = next
          }
          report.push({ engine, name, budget, styledColor, fen, moves, outcome: game.outcome ?? { reason: 'ply-limit' } })
        }
      } catch (reason) {
        report.push({ engine, name, budget, error: String(reason), entries })
      }
    }
    return report
  }, { engine, list, suite, budget, probe })
}

try {
  if (!process.env.CHESS_LAB_NO_RELOAD) await page.reload()
  await page.locator('.dashboard-header h1').waitFor()
  const setup = await page.evaluate(async () => {
    const { personalities } = await import('/src/core/personalities.ts')
    const { calibrationPositions } = await import('/src/core/opponent-lab.ts')
    const opens = (await import('/src/core/calibration-openings.json')).default
    return { names: Object.keys(personalities), fens: [opens[0].fen, opens[12].fen, ...calibrationPositions.slice(6, 11).map(row => row.fen)],
      extended: [...calibrationPositions.map(row => row.fen), ...opens.slice(0, 8).map(row => row.fen)] }
  })
  const jobs = []
  for (const [i, engine] of baseline.entries()) {
    if (!engines.has(engine)) continue
    if (probe === 'positions') {
      for (const budget of [[10, 240], [15, 800]]) {
        const fens = process.env.CHESS_LAB_EXTENDED_POSITIONS ? setup.extended.filter((_, index) => index % 3 === i % 3) :
          setup.fens.slice(i % 3, i % 3 + 2)
        jobs.push({ engine, names: setup.names, fens, budget })
      }
    } else {
      const names = setup.names.filter((_, index) => index % baseline.length === i)
      for (const name of names) jobs.push({ engine, names: [name], fens: [setup.fens[3 + (setup.names.indexOf(name) % 4)]], budget: [9, 170] })
      jobs.push({ engine, names: names.slice(0, 1), fens: [setup.fens[5 + i % 2]], budget: [15, 700] })
    }
  }
  function alreadyRan(task, name) {
    return results.filter(row => row.engine === task.engine && row.budget.join() === task.budget.join() && row.name === name).length >=
      (probe === 'games' && task.budget[1] > 400 ? 2 : 1)
  }
  const queue = jobs.map(task => ({ ...task, names: task.names.filter(name => !alreadyRan(task, name)) })).filter(task => task.names.length)
  let writes = Promise.resolve()
  await Promise.all(Array.from({ length: Math.min(queue.length, Number(process.env.CHESS_LAB_PERSONALITY_LANES ?? 1)) }, async () => {
    while (queue.length) {
      const task = queue.shift()
      const batch = await exercise(task.engine, task.names, task.fens, task.budget)
      const successful = new Set(batch.filter(row => !row.error).map(row => row.name))
      for (let i = results.length - 1; i >= 0; i--) {
        const row = results[i]
        if (row.engine === task.engine && row.budget.join() === task.budget.join() && successful.has(row.name)) results.splice(i, 1)
      }
      results.push(...batch)
      writes = writes.then(() => writeFile(path, JSON.stringify(results, null, 2)))
      await writes
      console.log(probe, task.engine, task.budget.join('/'), task.names.length, batch.filter(row => row.error).length)
    }
  }))
  assert.ok(results.length)
  assert.ok(results.some(row => !row.error))
} finally {
  if (results.length) await writeFile(path, JSON.stringify(results, null, 2))
  await browser.close()
}

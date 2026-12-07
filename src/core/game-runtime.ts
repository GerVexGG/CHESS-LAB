import { clockAt, flag, gameBoard, moveGame, pause } from './game'
import { expediteEngine, opponentMove, stopEngine } from './engine'
import { getEngine, useLab } from './store'
import { activeColor, engineFor, engineOwnsTurn } from './workbench'
import type { EngineFailure, Game } from './types'
import { movePhase } from './opponents'
import type { ChoiceEvidence } from './opponent-types'
import { moveCue, sound } from '../ui/sound'

type Job = { game: Game; background: boolean; immediate: boolean; wake?: () => void }
const jobs = new Map<string, Job>()
const channelFor = (id: string) => ('game:' + id) as `game:${string}`
const sameTurn = (game: Game, snapshot: Game) => game.anchor === snapshot.anchor && game.plies === snapshot.plies &&
  game.config === snapshot.config && game.blackConfig === snapshot.blackConfig && game.mode === snapshot.mode &&
  game.manualTurn === snapshot.manualTurn && game.manualBoth === snapshot.manualBoth && game.viewPly === snapshot.viewPly

export function interruptGame(id: string) {
  jobs.get(id)?.wake?.()
  if (jobs.delete(id)) stage(id)
  stopEngine(channelFor(id))
}

function stage(id: string, value?: string) {
  useLab.setState(state => {
    const gameEngineStages = { ...state.gameEngineStages }
    if (value) gameEngineStages[id] = value
    else delete gameEngineStages[id]
    return { gameEngineStages }
  })
}

export function moveDelay(game: Game, decision: ChoiceEvidence | undefined, fromBook: boolean, remaining: number, random = Math.random) {
  const config = game.blackConfig && activeColor(game) === 'b' ? game.blackConfig : game.config
  const pace = config.pace?.mode ?? 'instant'
  if (pace === 'instant' || config.ultimate) return 0
  const base = pace === 'fast' ? [85,220] : pace === 'measured' ? [350,850] : pace === 'custom' ?
    [config.pace?.min ?? 0, config.pace?.max ?? 0] : fromBook ? [100,350] :
      game.plies.length < 16 ? [220,620] : movePhase(gameBoard(game), game.plies.length) === 'end' ? [340,1100] : [450,1600]
  const delay = base[0] + Math.max(0, base[1] - base[0]) * random()
  const closeChoices = decision?.considered?.filter(row => row.loss != null && row.loss < 32).length
  const forced = gameBoard(game).moves().length === 1 || decision?.considered?.[0]?.score?.startsWith('#')
  const thought = pace !== 'human' || fromBook ? 1 : forced ? .55 : closeChoices === 1 ? .72 : closeChoices && closeChoices > 2 ? 1.15 : 1
  return Math.round(Math.max(0, Math.min(delay * thought, remaining - 300)))
}

function processMove(game: Game, background: boolean, immediate = false) {
  const job: Job = { game, background, immediate }
  jobs.set(game.id, job)
  const started = Date.now()
  const valid = () => jobs.get(game.id) === job
  const remaining = () => game.config.minutes ? clockAt(game, activeColor(game), Date.now())[activeColor(game)] : Infinity
  let recovery = 'Без перезапуска'
  async function request() {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const result = await opponentMove(game, channelFor(game.id), background, immediate, () => job.immediate, valid, attempt > 0)
        if (!result.draw && (!result.uci || !gameBoard(game).moves({ verbose: true }).some(move => move.lan === result.uci))) {
          throw Error('Движок не вернул легальный bestmove.')
        }
        return result
      } catch (error) {
        if (!valid() || String(error).includes('cancelled')) throw error
        if (attempt || remaining() < 3500 || /Ollama|отключён|исполняемый файл|очеред|ресурс/i.test(String(error))) {
          recovery = attempt ? 'Новый процесс также не вернул ход' : 'Повтор недоступен: время или ресурсы'
          throw error
        }
        recovery = 'Один повтор в новом процессе из той же позиции'
        stage(game.id, 'recovery')
      }
    }
    throw Error('Не удалось восстановить расчёт.')
  }
  void request().then(async ({ uci, book, key, decision, draw }) => {
    const state = useLab.getState()
    let current = state.games.find(row => row.id === game.id)
    if (jobs.get(game.id) !== job || !current || !running(current) || !sameTurn(current, game) || !engineOwnsTurn(current)) return
    if (!uci && draw) {
      state.updateGame({ ...pause(current), outcome: { reason: draw }, technicalFailure: undefined })
      return
    }
    if (!uci) throw new Error('Движок не вернул ход.')
    const fromBook = book.kind === 'book' || book.kind === 'transposition'
    const searchMs = Date.now() - started
    const delay = job.immediate || background ? 0 : moveDelay(current, decision, fromBook, remaining())
    const waitStart = Date.now()
    if (delay) {
      stage(game.id, 'delay')
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, delay)
        job.wake = () => { clearTimeout(timer); resolve() }
      })
      job.wake = undefined
    }
    current = useLab.getState().games.find(row => row.id === game.id)
    if (!valid() || !current || !running(current) || !sameTurn(current, game) || !engineOwnsTurn(current)) return
    let next = moveGame(current, uci, Date.now(), job.immediate ? 'expedited' : fromBook ? 'book' : 'engine')
    if (draw && !next.outcome && next.plies.length > current.plies.length) next = { ...pause(next), outcome: { reason: draw } }
    if (next === current) throw new Error('Движок вернул недопустимый ход.')
    const played = next.plies.length > current.plies.length
    const record = decision && { ...decision, character: decision.character ?? current.config.profile, searchMs, delayMs: Date.now() - waitStart,
      recovery: recovery === 'Без перезапуска' ? decision.recovery : recovery }
    state.updateGame({ ...next, technicalFailure: undefined, bookState: book, plies: played && record ? [...next.plies.slice(0, -1), { ...next.plies.at(-1)!, decision: record }] : next.plies })
    if (next.plies.length > current.plies.length && current.plies.length < 40) {
      const row = state.bookVisits.find(row => row.id === key) ?? { id: key, times: 0, moves: {} }
      state.put('bookVisits', { id: key, times: row.times + 1, moves: { ...row.moves, [uci]: (row.moves[uci] ?? 0) + 1 } })
    }
    if (state.route === 'game' && state.active === current.id && next.plies.length > current.plies.length) {
      sound(moveCue(gameBoard(next).history({ verbose: true }).at(-1)))
    }
  }).catch(error => {
    const state = useLab.getState()
    const current = state.games.find(row => row.id === game.id)
    if (jobs.get(game.id) !== job || !current || !sameTurn(current, game) || String(error).includes('cancelled')) return
    const engine = getEngine(engineFor(current, activeColor(current)))
    const details = (error as { report?: Partial<EngineFailure> })?.report
    const report = { ...details, id: crypto.randomUUID(), gameId: current.id, ply: current.plies.length, at: Date.now(),
      engine: engine?.name ?? current.config.engine, version: engine?.version ?? engine?.diagnostic?.identity?.name, reason: details?.reason ?? String(error), recovery }
    state.put('engineFailures', report)
    if (state.engineFailures.length >= 100) state.remove('engineFailures', state.engineFailures.at(-1)!.id)
    const freeze = !current.config.minutes || (Boolean(current.training) || current.unrated) && current.config.freezeOnFailure !== false
    state.updateGame({ ...(freeze ? pause(current) : current), technicalFailure: report.id })
    state.notify(String(error), 'error')
  }).finally(() => {
    if (jobs.get(game.id) === job) { jobs.delete(game.id); stage(game.id) }
  })
}

function running(game: Game) { return !game.paused && game.anchor !== null && !game.outcome }

export function moveEngineNow(game: Game) {
  if (!running(game) || game.viewPly != null || !engineOwnsTurn(game)) return
  const job = jobs.get(game.id)
  if (job) {
    job.immediate = true
    if (job.wake) { job.wake(); return }
    void expediteEngine(channelFor(game.id)).then(stopped => {
      const current = useLab.getState().games.find(row => row.id === game.id)
      if (stopped || jobs.get(game.id) !== job || !current || !running(current) || !sameTurn(current, game) || !engineOwnsTurn(current)) return
      interruptGame(game.id)
      processMove(current, false, true)
    })
    return
  }
  interruptGame(game.id)
  processMove(game, false, true)
}

export function startGameRuntime() {
  let queued = false
  let stopped = false
  let lastCheckpoint = 0
  function reconcile() {
    queued = false
    if (stopped) return
    const state = useLab.getState()
    if (!state.ready) return
    const open = new Set(state.desks[0].tabs.flatMap(tab => tab.kind === 'game' ? [tab.gameId] : []))
    const foreground = state.route === 'game' ? state.active : null
    let pendingBackground = false
    const now = Date.now()
    const checkpoint = now - lastCheckpoint >= 2500
    if (checkpoint) lastCheckpoint = now
    const entries = state.games.filter(game => open.has(game.id) && running(game))
      .sort((a, b) => Number(b.id === foreground) - Number(a.id === foreground) || a.updated - b.updated)
    const allowed = new Map(entries.map(game => [game.id, game]))
    for (const [id, job] of jobs) {
      const live = allowed.get(id)
      if (!live || (id !== foreground && !state.settings[0].backgroundGames) ||
        job.background !== (id !== foreground) || !sameTurn(live, job.game) || !engineOwnsTurn(live)) interruptGame(id)
      else if (job.background) pendingBackground = true
    }
    for (const game of entries) {
      const background = game.id !== foreground
      if (background && !state.settings[0].backgroundGames) {
        state.updateGame(pause(game, now))
        continue
      }
      const color = activeColor(game)
      if (game.config.minutes && clockAt(game, color, now)[color] <= 0) {
        interruptGame(game.id)
        state.updateGame(flag(game, now))
        continue
      }
      if (checkpoint) state.put('games', game, { ...pause(game, now), updated: game.updated })
      if (game.viewPly != null || !engineOwnsTurn(game) || game.technicalFailure || jobs.has(game.id) || background && pendingBackground) continue
      if (background) pendingBackground = true
      processMove(game, background)
    }
  }
  function schedule() {
    if (queued || stopped) return
    queued = true
    queueMicrotask(reconcile)
  }
  const unsubscribe = useLab.subscribe(schedule)
  const timer = setInterval(schedule, 220)
  schedule()
  return () => {
    stopped = true
    unsubscribe()
    clearInterval(timer)
    for (const id of jobs.keys()) interruptGame(id)
  }
}

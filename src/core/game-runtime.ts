import { clockAt, flag, gameBoard, moveGame, pause } from './game'
import { expediteEngine, opponentMove, stopEngine } from './engine'
import { useLab } from './store'
import { activeColor, engineOwnsTurn } from './workbench'
import type { Game } from './types'
import { moveCue, sound } from '../ui/sound'

type Job = { game: Game; background: boolean; immediate: boolean }
const jobs = new Map<string, Job>()
const channelFor = (id: string) => ('game:' + id) as `game:${string}`
const sameTurn = (game: Game, snapshot: Game) => game.anchor === snapshot.anchor && game.plies === snapshot.plies &&
  game.config === snapshot.config && game.mode === snapshot.mode && game.manualTurn === snapshot.manualTurn

export function interruptGame(id: string) {
  jobs.delete(id)
  stopEngine(channelFor(id))
}

function processMove(game: Game, background: boolean, immediate = false) {
  const job = { game, background, immediate }
  jobs.set(game.id, job)
  void opponentMove(game, channelFor(game.id), background, immediate, () => job.immediate, () => jobs.get(game.id) === job).then(({ uci, book, key }) => {
    const state = useLab.getState()
    const current = state.games.find(row => row.id === game.id)
    if (jobs.get(game.id) !== job || !current || !running(current) || !sameTurn(current, game) || !engineOwnsTurn(current)) return
    if (!uci) throw new Error('Движок не вернул ход.')
    const fromBook = book.kind === 'book' || book.kind === 'transposition'
    const next = moveGame(current, uci, Date.now(), job.immediate ? 'expedited' : fromBook ? 'book' : 'engine')
    if (next === current) throw new Error('Движок вернул недопустимый ход.')
    state.updateGame({ ...next, bookState: book })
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
    state.updateGame(pause(current))
    state.notify(String(error), 'error')
  }).finally(() => {
    if (jobs.get(game.id) === job) jobs.delete(game.id)
  })
}

function running(game: Game) { return !game.paused && game.anchor !== null && !game.outcome }

export function moveEngineNow(game: Game) {
  if (!running(game) || !engineOwnsTurn(game)) return
  const job = jobs.get(game.id)
  if (job) {
    job.immediate = true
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
      if (!engineOwnsTurn(game) || jobs.has(game.id) || background && pendingBackground) continue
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

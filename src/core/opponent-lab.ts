import { Chess } from 'chess.js'
import { play, replay, START, validatePosition } from './chess'
import { engineSearch, opponentMove, stopEngine, type Channel } from './engine'
import { defaultConfig, gamePgn, moveGame, newGame } from './game'
import { objectiveLoss } from './human-moves'
import { moveTraits, strengthRange } from './opponents'
import { getEngine, useLab } from './store'
import { activeColor } from './workbench'
import { invoke } from '@tauri-apps/api/core'
import type { Calibration, OpponentProfile, Tournament, TournamentOptions, TournamentRound } from './opponent-types'
import type { Game } from './types'
import { targetStrength } from './difficulty'
import calibrationOpenings from './calibration-openings.json'
import { studySearch } from './study-scheduling'
import { roundStatus } from './match-strength'

const middlegame = replay(START, ['e2e4','e7e5','g1f3','b8c6','f1c4','g8f6','d2d3','f8c5','c2c3','d7d6','e1g1','e8g8']).fen()
const academy = replay(START, ['e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5', 'g8f6']).fen()
export const practiceFen = '8/5k2/8/8/3K4/8/4Q3/8 w - - 0 1'
const suite = [
  { position: 'Начальная', phase: 'opening', fen: START },
  { position: 'Итальянская структура', phase: 'middle', fen: middlegame },
  { position: 'Мат в один', phase: 'middle', fen: academy },
  { position: 'Ферзь против короля', phase: 'end', fen: practiceFen },
] as const
export const calibrationPositions: { position: string; phase: 'opening' | 'middle' | 'end'; fen: string }[] = [
  ...suite,
  { position: 'Сицилианская защита', phase: 'opening', fen: replay(START, ['e2e4','c7c5','g1f3','d7d6','d2d4','c5d4','f3d4','g8f6','b1c3','a7a6']).fen() },
  { position: 'Французская структура', phase: 'opening', fen: replay(START, ['e2e4','e7e6','d2d4','d7d5','e4e5','c7c5','c2c3','b8c6','g1f3','d8b6']).fen() },
  { position: 'Гамбит и развитие', phase: 'opening', fen: replay(START, ['e2e4','e7e5','f2f4','e5f4','g1f3','g7g5']).fen() },
  { position: 'Защита под шахом', phase: 'middle', fen: replay(START, ['f2f3','e7e5','g2g3','d8h4']).fen() },
  { position: 'Открытый миттельшпиль', phase: 'middle', fen: replay(START, ['d2d4','d7d5','c2c4','e7e6','b1c3','g8f6','c1g5','f8e7','e2e3','e8g8','g1f3','b8d7']).fen() },
  { position: 'Защита против ферзя', phase: 'end', fen: practiceFen.replace(' w ', ' b ') },
  { position: 'Пешечное окончание', phase: 'end', fen: '8/8/3k4/3p4/3P4/3K4/4P3/8 w - - 0 1' },
  { position: 'Ладейное окончание', phase: 'end', fen: '8/5pk1/6p1/8/3P4/5KP1/5P2/3rR3 w - - 0 1' },
]
export type CalibrationTier = 'quick' | 'standard' | 'extended'

let calibration: AbortController | undefined
export function cancelCalibration() { calibration?.abort(); stopEngine('calibration') }
export async function calibrate(profile: OpponentProfile, repeats: number, progress: (label: string) => void, tier: CalibrationTier = 'quick') {
  if (calibration) throw Error('В очереди уже есть калибровка.')
  const controller = new AbortController()
  const signal = controller.signal
  calibration = controller
  const entry = getEngine(profile.config.engine)
  const signature = JSON.stringify([2, tier, entry?.version, entry?.exe, entry?.weights, entry?.options, profile.config, profile.policy])
  const id = profile.id
  const previous = useLab.getState().calibrations.find(row => row.id === id && row.signature === signature)
  const positions = tier === 'quick' ? suite : calibrationPositions
  const budgets = tier === 'extended' ? [130, 420] : [300]
  const total = repeats * positions.length * budgets.length * 2
  const resumed = previous?.progress && previous.progress.planned === total && previous.progress.completed < total ? previous.progress.completed : 0
  let cursor = 0
  let record: Calibration = { id, name: profile.name, signature, samples: resumed && previous ? previous.samples : [], progress: { planned: total, completed: resumed },
    model: entry?.version ?? entry?.name, engineVersion: entry?.version ?? entry?.name, strength: strengthRange(entry) }
  const save = (patch: Partial<Calibration>) => {
    record = { ...record, ...patch }
    useLab.getState().put('calibrations', record)
  }
  const channel = 'calibration'
  const search = (request: Parameters<typeof engineSearch>[1], cached?: boolean) =>
    studySearch(channel, () => !signal.aborted, () => engineSearch(channel, request, cached))
  save({})
  try {
    for (let loop = 0; loop < repeats; loop++) for (const timeMs of budgets) for (const scenario of positions) {
      signal.throwIfAborted()
      progress(scenario.position + ' · ' + (loop + 1) + '/' + repeats)
      const board = validatePosition(scenario.fen)
      const basis = { fen: scenario.fen, moves: [], depth: 10, timeMs: 260, multiPv: 1, hash: 24, threads: 1 }
      const engine = profile.config.engine
      const measured = { ...basis, engine, entry, depth: tier === 'extended' && timeMs > 200 ? 12 : 9, timeMs, maximum: profile.config.max,
        elo: profile.config.max ? undefined : profile.config.elo, skill: !profile.config.max && profile.config.elo < 1320 ?
          Math.round(Math.max(0, (profile.config.elo - 900) / 105)) : undefined }
      for (const warm of [false, true]) {
        if (cursor++ < resumed) continue
        signal.throwIfAborted()
        const start = performance.now()
        const result = await search({ ...measured, oneShot: false, coldStart: !warm, idleSeconds: 30 }, false)
        const wallMs = Math.round(performance.now() - start)
        let uci = result.bestMove
        if (!profile.config.max && !id.startsWith('calibration-')) {
          const game = newGame({ ...profile.config, player: 'b', think: 300, depth: 9, threads: 1, hash: 24, minutes: 0,
            opponent: { ...profile.policy, adapt: 'fixed' } }, scenario.fen)
          const choice = await studySearch(channel, () => !signal.aborted, valid =>
            opponentMove({ ...game, paused: false, mode: 'versus' }, channel, false, false, () => false, valid))
          uci = choice.uci
        }
        const facts = uci ? moveTraits(board, uci) : undefined
        if (!facts || !uci) throw Error('Движок не прислал легальный ход для ' + scenario.position)
        signal.throwIfAborted()
        const reference = (await search({ ...basis, engine: 'stockfish' })).lines[0]
        signal.throwIfAborted()
        const line = reference?.pv[0] === uci ? reference : (await search({ ...basis, engine: 'stockfish', roots: [uci] })).lines[0]
        const loss = reference && line?.pv[0] === uci ? objectiveLoss(reference, line) : undefined
        const child = new Chess(board.fen())
        play(child, uci)
        const elo = result.identity?.options.find(option => /^UCI_Elo$/i.test(option.name))
        const range = elo?.min != null && elo.max != null && result.identity?.options.some(option => /^UCI_LimitStrength$/i.test(option.name))
          ? { min: elo.min, max: elo.max, unit: 'UCI Elo' } : record.strength
        const sample = { at: Date.now(), position: scenario.position, phase: scenario.phase, uci, wallMs,
          startupMs: result.startupMs, reused: result.reused, depth: result.lines[0]?.depth, nodes: result.nodes, nps: result.nps,
          bytes: result.memoryBytes, hash: basis.hash, threads: basis.threads, capture: Boolean(facts.move.captured),
          exchange: facts.exchange, forcing: facts.forcing, good: scenario.fen === academy ? child.isCheckmate() : loss == null ? null : loss <= 30, loss }
        save({ samples: [...record.samples, sample].slice(-400), strength: range, model: result.identity?.name ?? record.model, error: undefined,
          progress: { planned: total, completed: cursor } })
      }
    }
  } catch (error) {
    if (!signal.aborted) { save({ error: String(error) }); throw error }
  } finally { calibration = undefined }
}

export function calibrationSummary(row?: Calibration) {
  const samples = row?.samples ?? []
  const avg = (values: (number | undefined)[]) => {
    const valid = values.filter((value): value is number => value != null)
    return valid.length ? Math.round(valid.reduce((sum, value) => sum + value, 0) / valid.length) : undefined
  }
  const stable = new Map<string, Set<string>>()
  for (const sample of samples) {
    const options = stable.get(sample.position) ?? new Set()
    options.add(sample.uci); stable.set(sample.position, options)
  }
  return { n: samples.length, nps: avg(samples.map(sample => sample.nps && sample.nps < 1e9 ? sample.nps : undefined)),
    memory: avg(samples.map(sample => sample.bytes)),
    wall: avg(samples.map(sample => sample.wallMs)), cold: avg(samples.filter(sample => !sample.reused).map(sample => sample.startupMs)),
    warm: avg(samples.filter(sample => sample.reused).map(sample => sample.startupMs)), averageLoss: avg(samples.map(sample => sample.loss)),
    stable: [...stable.values()].filter(set => set.size === 1).length, positions: stable.size, checks: samples.filter(sample => sample.forcing).length,
    exchanges: samples.filter(sample => sample.exchange).length, captures: samples.filter(sample => sample.capture).length,
    tactical: samples.filter(sample => sample.position === 'Мат в один' && sample.good).length,
    tacticalTotal: samples.filter(sample => sample.position === 'Мат в один').length,
    endgameLoss: avg(samples.filter(sample => sample.phase === 'end').map(sample => sample.loss)),
    opening: [...new Set(samples.filter(sample => sample.phase === 'opening').map(sample => sample.uci))] }
}

const running = new Map<string, Set<Channel>>()
export function tournamentChannels(id: string) { return running.get(id) }

const matchStarts = [
  START, middlegame,
  replay(START, ['d2d4','d7d5','c2c4','e7e6','b1c3','g8f6']).fen(),
  replay(START, ['e2e4','c7c5','g1f3','d7d6','d2d4','c5d4','f3d4','g8f6','b1c3','a7a6']).fen(),
  replay(START, ['g1f3','d7d5','g2g3','g8f6','f1g2','g7g6','e1g1','f8g7']).fen(),
  replay(START, ['e2e4','e7e6','d2d4','d7d5','b1c3','g8f6','e4e5','f6d7']).fen(),
]

function matchConfig(profile: OpponentProfile, options: TournamentOptions) {
  return { ...profile.config, player: 'w' as const, minutes: options.minutes, increment: options.increment,
    depth: options.depth, think: options.timeMs, hash: options.hash, threads: options.threads, pace: { mode: 'instant' as const },
    nodeLimit: options.nodes || undefined, repertoire: options.openingBook ? profile.config.repertoire : 'any',
    opponent: { ...profile.policy, adapt: 'fixed' as const, repertoire: options.openingBook ? profile.policy.repertoire : {
      w: { ...profile.policy.repertoire.w, mode: 'any', additional: [] }, b: { ...profile.policy.repertoire.b, mode: 'any', additional: [] },
    } },
  } satisfies Game['config']
}

export function newTournament(title: string, options: TournamentOptions) {
  const state = useLab.getState()
  const participants = [...new Map(options.participants.map(row => [row.id, row])).values()].slice(0, 8)
    .map(row => ({ ...structuredClone(row), sample: undefined, config: { ...row.config,
      engineName: getEngine(row.config.engine, state)?.name, nativeOptions: { ...(row.config.nativeOptions ?? getEngine(row.config.engine, state)?.options) } } }))
  if (options.mode === 'character') {
    const profile = participants[0]
    if (!profile || profile.config.max || profile.config.policy === 'strong') throw Error('Выберите характер соперника с обычной силой.')
    participants.splice(1, participants.length, { ...structuredClone(profile), id: profile.id + '-reference', name: profile.name + ' · базовая политика',
      config: { ...profile.config, profile: 'Базовая политика', personality: undefined, style: defaultConfig.style, diversity: 0, policy: 'balanced' },
      policy: { ...profile.policy, human: false } })
  }
  if (participants.length < 2) throw Error('Выберите хотя бы двух соперников.')
  const pairs = participants.flatMap((white, i) => participants.slice(i + 1).map(black => [white.id, black.id] as const))
    .filter(([white]) => options.mode === 'round-robin' || white === participants[0].id)
    .slice(0, options.mode === 'match' || options.mode === 'character' ? 1 : undefined)
  if (pairs.length * options.repeats > 128) throw Error('В одной очереди допускается до 128 пар. Уменьшите число повторов.')
  const rounds: TournamentRound[] = []
  const startingFens = options.validation ? calibrationOpenings.map(row => row.fen) : matchStarts
  for (let repeat = 0; repeat < options.repeats; repeat++) for (const [white, black] of pairs) {
    const fen = options.starts === 'varied' ? startingFens[repeat % startingFens.length] : START
    const pair = crypto.randomUUID()
    rounds.push({ id: crypto.randomUUID(), pair, white, black, fen }, { id: crypto.randomUUID(), pair, white: black, black: white, fen })
  }
  const { limits, syzygy } = state.settings[0]
  const strengthProfiles = participants.map(profile => {
    const engine = getEngine(profile.config.engine, state)
    const config = matchConfig(profile, options)
    return { participant: profile.id, engine: profile.config.engine, version: engine?.version ?? engine?.diagnostic?.identity?.name,
      fingerprint: engine?.diagnostic?.fingerprint, config, limits: { ...limits }, syzygy,
      tuning: config.targetElo == null && !config.max ? undefined : targetStrength(engine, config.targetElo ?? config.elo, config.max, config).applied,
      engineLimits: { threads: engine?.threadLimit, hash: engine?.hashLimit } }
  })
  return { id: crypto.randomUUID(), title, created: Date.now(), status: 'queued',
    options: { ...options, participants }, rounds, strengthProfiles } satisfies Tournament
}

function updateTournament(id: string, patch: (row: Tournament) => Tournament) {
  const state = useLab.getState()
  const row = state.tournaments.find(row => row.id === id)
  if (row) {
    const next = patch(row)
    state.put('tournaments', next, { ...next, rounds: next.rounds.map(round => ({ ...round, game: undefined, elapsedMs: undefined })) })
  }
}

export function stopTournament(id: string, status: 'paused' | 'stopped') {
  updateTournament(id, row => ({ ...row, status }))
  for (const channel of running.get(id) ?? []) stopEngine(channel)
}

export function pauseTournaments() {
  for (const id of running.keys()) stopTournament(id, 'paused')
}

export async function runTournament(id: string) {
  if (running.has(id) && useLab.getState().tournaments.find(row => row.id === id)?.status !== 'running') {
    while (running.has(id)) await new Promise(resolve => setTimeout(resolve, 30))
  }
  const initial = useLab.getState().tournaments.find(row => row.id === id)
  if (!initial || running.size || initial.status === 'done') return
  const state = useLab.getState()
  const { options, strengthProfiles } = initial
  const entries = [...new Set(strengthProfiles?.filter(profile => profile.fingerprint).map(profile => profile.engine))].flatMap(id => {
    const entry = getEngine(id, state)
    return entry ? [entry] : []
  })
  try {
    const verified = entries.length ? await invoke<Record<string,string>>('engine_fingerprints', { entries }) : {}
    if (running.size || useLab.getState().tournaments.find(row => row.id === id)?.status !== initial.status) return
    if (strengthProfiles?.some(profile => {
      const engine = getEngine(profile.engine)
      return !engine || engine.disabled || profile.fingerprint && verified[profile.engine] !== profile.fingerprint ||
        engine.version && profile.version && engine.version !== profile.version ||
        profile.engineLimits && (profile.engineLimits.threads !== engine.threadLimit || profile.engineLimits.hash !== engine.hashLimit)
    })) throw Error('Движок или параметры запуска изменились. Создайте новый матч для сопоставимых результатов.')
  } catch (error) {
    state.notify(String(error), 'error')
    return
  }
  const channels = new Set<Channel>()
  running.set(id, channels)
  updateTournament(id, row => ({ ...row, status: 'running' }))
  const active = () => useLab.getState().tournaments.find(row => row.id === id)?.status === 'running'
  function updateRound(roundId: string, patch: Partial<TournamentRound>) {
    const state = useLab.getState()
    const row = state.tournaments.find(row => row.id === id)
    if (!row) return
    if (patch.game) state.put('tournamentGames', { id: roundId, tournamentId: id, game: patch.game, elapsedMs: patch.elapsedMs ??
      row.rounds.find(round => round.id === roundId)?.elapsedMs ?? 0 })
    const next = { ...row, rounds: row.rounds.map(round => round.id === roundId ? { ...round, ...patch } : round) }
    if ('error' in patch || patch.game?.outcome) updateTournament(id, () => next)
    else useLab.setState({ tournaments: state.tournaments.map(item => item.id === id ? next : item) })
  }
  async function roundGame(round: TournamentRound) {
    const white = options.participants.find(row => row.id === round.white)!
    const black = options.participants.find(row => row.id === round.black)!
    const channel = ('tournament:' + round.id) as Channel
    channels.add(channel)
    let elapsed = round.elapsedMs ?? 0
    const config = (row: OpponentProfile) => strengthProfiles?.find(profile => profile.participant === row.id)?.config ?? matchConfig(row, options)
    let game: Game = round.game ?? { ...newGame(config(white), round.fen), title: white.name + ' — ' + black.name,
      mode: 'engines', blackConfig: config(black), unrated: true }
    updateRound(round.id, { game, error: undefined, elapsedMs: elapsed })
    try {
      while (active() && !game.outcome && game.plies.length < options.maxPly) {
        let started = Date.now()
        let search = { ...game, paused: false, anchor: started }
        const profile = strengthProfiles?.find(profile => profile.participant === (activeColor(game) === 'b' ? black.id : white.id))
        const decision = await studySearch(channel, active, valid => {
          started = Date.now()
          search = { ...game, paused: false, anchor: started }
          return opponentMove(search, channel, false, false, () => false, valid, false,
            profile && { limits: profile.limits, syzygy: profile.syzygy })
        })
        if (!active()) break
        if (!decision.uci) throw Error('Движок не вернул легального ответа.')
        const next = moveGame(search, decision.uci, Date.now(), ['book','transposition'].includes(decision.book.kind) ? 'book' : 'engine')
        if (next.plies.length === game.plies.length && !next.outcome) throw Error('Ответ движка незаконен.')
        game = { ...next, paused: true, anchor: null, bookState: decision.book, plies: next.plies.length > game.plies.length && decision.decision ?
          [...next.plies.slice(0, -1), { ...next.plies.at(-1)!, decision: decision.decision }] : next.plies }
        elapsed += Date.now() - started
        updateRound(round.id, { game, elapsedMs: elapsed })
      }
      if (active() && !game.outcome && game.plies.length >= options.maxPly) {
        updateRound(round.id, { game: { ...game, outcome: { reason: 'Ничья по лимиту полуходов турнира' } } })
      }
    } catch (error) {
      if (active()) {
        const previous = useLab.getState().tournaments.find(row => row.id === id)?.rounds.find(row => row.id === round.id)
        updateRound(round.id, { error: String(error), failures: (previous?.failures ?? 0) + 1 })
        stopTournament(id, 'paused')
      }
    } finally { channels.delete(channel) }
  }
  const queue = initial.rounds.filter(round => !round.game?.outcome)
  try {
    await Promise.all(Array.from({ length: Math.max(1, Math.min(queue.length, options.parallel, 4)) }, async () => {
      while (queue.length && active()) await roundGame(queue.shift()!)
    }))
    if (active()) updateTournament(id, row => ({ ...row, status: 'done' }))
  } finally { running.delete(id) }
}

export function tournamentTable(tournament: Tournament) {
  const groups = new Map<string, TournamentRound[]>()
  for (const [index, round] of tournament.rounds.entries()) {
    const key = round.pair ?? String(Math.floor(index / 2))
    groups.set(key, [...groups.get(key) ?? [], round])
  }
  const complete = [...groups.values()].filter(([first, second, extra]) => first && second && !extra &&
    first.fen === second.fen && first.white === second.black && first.black === second.white &&
    [first, second].every(round => roundStatus(round) === 'natural'))
  return tournament.options.participants.map(profile => {
    const outcome = tournament.rounds.filter(round => roundStatus(round) === 'natural' && [round.white, round.black].includes(profile.id))
    const wins = outcome.filter(round => round.game?.outcome?.winner === (round.white === profile.id ? 'w' : 'b')).length
    const draws = outcome.filter(round => !round.game?.outcome?.winner).length
    const pairs = complete.filter(([first]) => [first.white, first.black].includes(profile.id))
    const played = pairs.flat()
    const points = played.reduce((sum, row) => sum + (row.game?.outcome?.winner ?
      Number(row.game.outcome.winner === (row.white === profile.id ? 'w' : 'b')) : .5), 0)
    const positions = new Set(played.map(row => row.fen)).size
    return { profile, wins, draws, losses: outcome.length - wins - draws, points: wins + draws * .5, games: outcome.length,
      scored: played.length, pairs: pairs.length, positions, scorePercent: played.length ? Math.round(100 * points / played.length) : undefined }
  }).sort((a, b) => b.points - a.points)
}

export function strengthProfileText(profile: NonNullable<Tournament['strengthProfiles']>[number]) {
  const config = profile.config
  const applied = profile.tuning ?? 'Уставка ' + config.elo + ' · прежний профиль'
  return [profile.version ?? profile.engine, applied, config.profile, 'до ' + config.depth + ' / ' + config.think + ' мс',
    'потоки ' + Math.min(config.threads, profile.engineLimits?.threads || Infinity, profile.limits?.threads ?? Infinity),
    'Hash ' + Math.min(config.hash, profile.engineLimits?.hash || Infinity, profile.limits?.memory ?? Infinity) + ' МиБ',
    config.nodeLimit ? 'узлы ' + config.nodeLimit : '', config.minutes ? config.minutes + ' + ' + config.increment : 'без часов'].filter(Boolean).join(' · ')
}

export function tournamentPgn(row: Tournament) {
  return row.rounds.flatMap(round => round.game?.plies.length ? [gamePgn({
    ...round.game, outcome: roundStatus(round) === 'natural' ? round.game.outcome : undefined,
    headers: { Event: row.title, Termination: round.error ? 'technical failure' : round.game.outcome?.reason ?? 'unfinished',
      White: row.options.participants.find(profile => profile.id === round.white)!.name,
      Black: row.options.participants.find(profile => profile.id === round.black)!.name },
  })] : []).join('\n\n')
}

import { invoke, isTauri } from '@tauri-apps/api/core'
import { Chess } from 'chess.js'
import { claimReason, intendedDraws, replay } from './chess'
import { clockAt, pause } from './game'
import type { EngineEntry, EngineId, EngineLine, EngineResult, Game, GameConfig, ResourceLimits } from './types'
import { getEngine, useLab } from './store'
import { engineFor } from './workbench'
import { chooseBookMove, chooseRareBookMove, getOpeningBook, positionKey, weightedChoice } from './opening-book'
import { humanPolicy, objectiveLoss } from './human-moves'
import { humanChoice, moveTraits, stylePreference } from './opponents'
import type { ChoiceEvidence } from './opponent-types'
import { characterFit, personality, personalityFeatures, rodentPersonalities } from './personalities'
import { strengthSettings, targetStrength, ultimateConfig } from './difficulty'

export type Channel = 'game' | 'analysis' | 'coach' | 'coach-tool' | 'compare-left' | 'compare-right' | 'diagnostic' |
  'full-analysis' | 'human-analysis' | 'calibration' | 'imitation' | 'practice' | 'exercise' | `game:${string}` | `tournament:${string}`
type Request = {
  engine: EngineId; fen: string; moves: string[]; depth: number; timeMs: number; multiPv: number;
  threads: number; hash: number; elo?: number; skill?: number; roots?: string[]; syzygy?: string;
  entry?: EngineEntry; priority?: number; limits?: ResourceLimits;
  ollamaAddress?: string;
  idleSeconds?: number; oneShot?: boolean;
  humanPolicy?: boolean; nodes?: number;
  coldStart?: boolean;
  maximum?: boolean; infinite?: boolean;
}
const cache = new Map<string, EngineResult>()
const jobs = new Map<Channel, string>()
export function engineCacheBytes() {
  return new TextEncoder().encode(JSON.stringify([...cache])).byteLength - 2
}
export function clearEngineCache() { cache.clear() }

export interface EngineAdapter {
  search(channel: Channel, request: Pick<Request, 'fen'> & Partial<Request>, cached?: boolean): Promise<EngineResult>
  cancel(channel: Channel): void
  restart(engine: EngineId): Promise<void>
}

export const localEngine: EngineAdapter = {
  search: engineSearch,
  cancel: stopEngine,
  async restart(engine) {
    cache.clear()
    await invoke('stop_engine_tasks', { engine })
  },
}

export async function engineSearch(channel: Channel, partial: Pick<Request, 'fen'> & Partial<Request>, cached = true) {
  if (!isTauri()) throw new Error('Для UCI-движка запустите приложение Windows.')
  const request: Request = {
    engine: 'stockfish', moves: [], depth: 14, timeMs: 600, multiPv: 3, threads: 2,
    hash: 64, syzygy: useLab.getState().settings[0].syzygy, ...partial,
  }
  request.entry ??= getEngine(request.engine)
  if (request.entry?.threadLimit) request.threads = Math.min(request.threads, request.entry.threadLimit)
  if (request.entry?.hashLimit) request.hash = Math.min(request.hash, request.entry.hashLimit)
  request.limits ??= useLab.getState().settings[0].limits
  request.idleSeconds ??= request.limits.idleSeconds
  request.oneShot ??= request.entry?.oneShot
  if (request.entry?.adapter === 'leela') request.ollamaAddress = useLab.getState().settings[0].llm.url
  request.priority ??= channel.startsWith('game') ? 0 : channel.startsWith('tournament:') || channel === 'calibration' || channel === 'imitation' ? 5 :
    channel === 'diagnostic' || channel === 'coach' || channel === 'coach-tool' ? 1 : channel === 'full-analysis' ? 3 : 2
  if (request.entry?.disabled || request.entry?.removed) throw new Error('Движок отключён в библиотеке.')
  const key = JSON.stringify(request)
  const result = cached ? cache.get(key) : undefined
  if (result) return result
  const token = crypto.randomUUID()
  jobs.set(channel, token)
  try {
    let fresh: EngineResult
    try { fresh = await invoke<EngineResult>('search_engine', { request: { channel, token, ...request } }) }
    catch (error) {
      let report: import('./types').EngineFailure | undefined
      try { report = JSON.parse(String(error)) } catch { /* Older native errors are plain strings. */ }
      throw Object.assign(new Error(report?.reason ?? String(error)), { report })
    }
    if (jobs.get(channel) !== token) throw new Error('cancelled')
    if (cached) {
      if (cache.size >= 320) cache.delete(cache.keys().next().value!)
      cache.set(key, fresh)
    }
    return fresh
  } finally {
    if (jobs.get(channel) === token) jobs.delete(channel)
  }
}

export function stopEngine(channel: Channel) {
  const token = jobs.get(channel)
  if (isTauri() && token) {
    jobs.delete(channel)
    void invoke('cancel_engine', { channel, token }).catch(console.error)
  }
}

export function stopAllEngines() {
  for (const channel of jobs.keys()) stopEngine(channel)
}

export function stopCalculations() {
  const state = useLab.getState()
  for (const game of state.games) if (game.anchor !== null) state.updateGame(pause(game))
  stopAllEngines()
  if (isTauri()) {
    void invoke('stop_engine_tasks', { engine: null }).catch(console.error)
    void invoke('ollama_cancel_active').catch(console.error)
  }
  for (const tournament of state.tournaments) if (tournament.status === 'running') {
    const paused = { ...tournament, status: 'paused' as const }
    state.put('tournaments', paused, { ...paused, rounds: paused.rounds.map(round => ({ ...round, game: undefined, elapsedMs: undefined })) })
  }
}

export async function expediteEngine(channel: Channel) {
  const token = jobs.get(channel)
  if (!token || !isTauri()) return false
  return invoke<boolean>('expedite_engine', { channel, token }).catch(() => false)
}

export function score(line: EngineLine) {
  if (line.mate !== null) return Math.sign(line.mate || 1) * (1000 - Math.min(99, Math.abs(line.mate)))
  return line.centipawns ?? 0
}

export function displayScore(line?: EngineLine, sign = 1) {
  if (!line) return '—'
  if (line.mate !== null) return '#' + line.mate * sign
  const pawns = (line.centipawns ?? 0) * sign / 100
  return (pawns > 0 ? '+' : '') + pawns.toFixed(2)
}

export function styleCandidates(board: Chess, lines: EngineLine[], config: GameConfig, baseline?: string | null, random = Math.random) {
  const top = lines[0]
  if (!top) return { candidates: [], limit: 0, floor: 0 }
  const style = config.style
  const definition = personality(config.profile, config.personality)
  const budget = 20 + style.risk * .75 + (definition?.weights.risk ?? 0) * .25
  const slip = random() * 100 < style.mistakes
  const limited = lines.find(line => line.pv[0] === baseline)
  const controlled = config.targetElo != null && config.targetElo < 1800
  const target = limited ? controlled ? objectiveLoss(top, limited) : Math.min(70, objectiveLoss(top, limited)) : 0
  const tolerance = Math.min(budget + (slip ? 60 : 0), config.maxLoss ?? 180, definition?.budget ?? Infinity)
  const limit = controlled ? target + tolerance : Math.min(target + budget + (slip ? 60 : 0), config.maxLoss ?? 180, definition?.budget ?? Infinity)
  const floor = controlled ? Math.max(0, target - Math.min(tolerance, 35)) : 0
  const candidates = lines.flatMap((line, index) => {
    const loss = objectiveLoss(top, line)
    const traits = moveTraits(board, line.pv[0])
    if (!traits) return []
    const features = personalityFeatures(board, line.pv[0], { index, principal: line.pv })
    const fit = characterFit(config, features) + stylePreference(style, traits, 4) * .45
    return [{ uci: line.pv[0], score: displayScore(line), loss, fit: Math.round(fit), weight: fit - Math.abs(loss - target) * (definition ? .62 : 1) }]
  })
  return { candidates, limit, floor }
}

export function chooseStyleMove(board: Chess, lines: EngineLine[], config: GameConfig, baseline?: string | null, random = Math.random) {
  return selectStyleMove(lines, config, styleCandidates(board, lines, config, baseline, random), random)
}

function selectStyleMove(lines: EngineLine[], config: GameConfig, { candidates, limit, floor }: ReturnType<typeof styleCandidates>, random = Math.random) {
  const top = lines[0]
  if (!top) return
  if (top.mate !== null && top.mate > 0 && (config.targetElo == null || config.targetElo >= 1800)) return top.pv[0]
  const sorted = candidates.filter(row => row.loss >= floor && row.loss <= limit).sort((a,b) => b.weight - a.weight)
  if (!sorted.length) return
  const diversity = (config.diversity ?? 0) / 100
  if (!diversity || config.policy === 'strong' || random() >= diversity) return sorted[0]?.uci ?? top.pv[0]
  const softness = config.policy === 'random' ? 108 : config.policy === 'risk' ? 85 : 38
  return weightedChoice(sorted, candidate => Math.exp(Math.max(-12, (candidate.weight - sorted[0].weight) / softness)), random)?.uci ?? top.pv[0]
}

type TurnChoice = {
  uci: string | null; key: string; book: NonNullable<Game['bookState']>; decision?: ChoiceEvidence; draw?: string
}

export async function opponentMove(game: Game, channel: Channel = 'game', background = false, immediate = false,
  expedited = () => immediate, valid = () => true, coldStart = false, resources?: Pick<Request, 'limits' | 'syzygy'>): Promise<TurnChoice> {
  const search = (partial: Pick<Request, 'fen'> & Partial<Request>, cached = true) =>
    engineSearch(channel, { ...resources, ...partial }, cached)
  const moves = game.plies.map(step => step.uci)
  const board = replay(game.fen, moves)
  const snapshot = board.turn() === 'b' && game.blackConfig ? game.blackConfig : game.config
  const ultimate = snapshot.ultimate && snapshot.engine === 'stockfish' && game.mode !== 'engines'
  const config = ultimate ? ultimateConfig(snapshot, snapshot.ultimate!) : snapshot
  const { depth, threads, hash, style, max } = config
  const engine = engineFor(game, board.turn())
  const state = useLab.getState()
  const entry = ultimate ? { id: 'stockfish', name: 'Stockfish 19', adapter: 'uci' as const, disabled: false, options: {} } : getEngine(engine, state)
  const numericTarget = config.targetElo == null ? undefined : targetStrength(entry, config.targetElo, max)
  const target = numericTarget ?? (config.difficulty == null ? undefined : strengthSettings(entry, config.difficulty))
  const elo = target?.elo ?? config.elo
  const fixedOptions = game.mode === 'engines' && board.turn() === 'b' && !game.blackConfig ? config.blackNativeOptions : config.nativeOptions
  const nativeStyle = engine === 'rodent' && !max && !config.personality && !immediate && !coldStart ? rodentPersonalities[config.profile] : undefined
  const nativeOptions = nativeStyle && entry ? { ...(fixedOptions ?? entry.options), PersonalityFile: 'personalities/' + nativeStyle + '.txt' } : fixedOptions
  const key = (config.opponent?.id ?? engine) + '|' + positionKey(board)
  const tournament = channel.startsWith('tournament:')
  const visits = tournament ? undefined : state.bookVisits.find(row => row.id === key)
  const priority = tournament ? 5 : background ? 4 : 0
  const model = Math.min(1900, Math.max(1100, 1100 + Math.round((elo - 1100) / 200) * 200))
  const budget = Math.min(target?.time ?? Infinity, config.think)
  const remaining = config.minutes ? clockAt(game, board.turn(), Date.now())[board.turn()] : Infinity
  const timeMs = Math.max(40, Math.min(ultimate ? 300_000 : 30_000, config.timePolicy === 'clock' && config.minutes ? Math.min(budget, remaining / (ultimate ? 16 : 30)) : budget,
    Math.floor(remaining - 220)))
  const rule = config.opponent?.repertoire[board.turn()]
  const mode = rule?.mode ?? config.repertoire
  const hasBook = !max && !immediate && !coldStart && (mode !== 'any' || Boolean(rule?.additional?.length)) && (!rule || moves.length < rule.depth)
  if (hasBook) {
    const personal = new Set(state.openings.filter(row => row.repertoire).map(row => row.id))
    const books = mode === 'archive' ? [] : await getOpeningBook(state.customOpenings)
    if (!valid()) throw Error('cancelled')
    const fromArchive = config.opponent?.book?.[positionKey(board)] ?? []
    const options = mode === 'archive' ? fromArchive.filter(row => board.moves({ verbose: true }).some(move => move.lan === row.uci))
      .map(row => ({ uci: row.uci, weight: row.count, name: 'Книга из партий', exact: true, visitCount: visits?.moves[row.uci] ?? 0 })) :
      books.flatMap(book => [...new Set([mode, ...rule?.additional ?? []])].flatMap(repertoire =>
        book.options(board, moves, { ...config, repertoire }, personal, visits, rule)))
    const unique = new Map<string, typeof options[number]>()
    for (const option of options) {
      const earlier = unique.get(option.uci)
      unique.set(option.uci, earlier ? { ...earlier, exact: earlier.exact || option.exact, weight: Math.max(earlier.weight, option.weight) } : option)
    }
    const rare = rule?.antiRepeat ?? (['anti', 'adaptive'].includes(mode) || ['anti', 'rare'].includes(config.policy ?? ''))
    const bookGuard = mode === 'surprise' ? Math.min(90, config.bookGuard || 65) : config.bookGuard ?? 0
    const basis = { fen: game.fen, moves, depth: 13, timeMs: background ? 95 : 180, multiPv: 1, threads: 1, hash: 16, priority }
    const pool = [...unique.values()]
    const base = bookGuard && pool.length && !expedited() ? (await search(basis)).lines[0] : undefined
    for (let attempt = 0; pool.length && attempt < (mode === 'surprise' ? 3 : 1) && !expedited(); attempt++) {
      if (!valid()) throw Error('cancelled')
      const picked = mode === 'surprise' ? chooseRareBookMove(pool) : chooseBookMove(pool, mode === 'random', rare)
      if (!picked) break
      pool.splice(pool.indexOf(picked), 1)
      const candidate = base && (base.pv[0] === picked.uci ? base : (await search({ ...basis, roots: [picked.uci] })).lines[0])
      const loss = base && candidate?.pv[0] === picked.uci ? objectiveLoss(base, candidate) : undefined
      if (!valid()) throw Error('cancelled')
      if (!expedited() && (!bookGuard || loss != null && loss <= bookGuard)) return { uci: picked.uci, key,
        book: { kind: picked.exact ? 'book' : 'transposition', name: picked.name },
        decision: { engine, source: 'book', bookCount: picked.weight, options: unique.size, loss,
          allowedLoss: bookGuard || undefined, auxiliary: bookGuard ? 'stockfish' : undefined,
          considered: [...unique.values()].slice(0, 24).map(row => ({ uci: row.uci, loss: row.uci === picked.uci ? loss : undefined })),
          evidence: [picked.name, ...(rare || mode === 'surprise' ? ['Учтены предыдущие выборы этого соперника'] : [])] } } satisfies TurnChoice
    }
  }
  if (!valid()) throw Error('cancelled')
  const character = personality(config.profile, config.personality)
  if ((config.opponent?.human || (character?.weights.human ?? 0) >= 55 || entry?.adapter === 'maia3' && character) &&
    !max && !immediate && !coldStart && remaining > 4500) {
    const auxiliary = config.opponent?.auxiliary ? getEngine(config.opponent.auxiliary, state) : undefined
    const nativeHuman = entry?.adapter === 'maia' || entry?.adapter === 'maia3'
    const auxiliaryHuman = auxiliary?.adapter === 'maia' || auxiliary?.adapter === 'maia3'
    const modelEngine = nativeHuman ? engine : auxiliaryHuman ? auxiliary.id : 'maia3'
    const scoringEngine = nativeHuman && auxiliary && !auxiliary.disabled && !auxiliaryHuman ? auxiliary.id : nativeHuman ? 'stockfish' : engine
    try {
      const basis = { fen: game.fen, moves, depth: Math.min(depth, 16), timeMs: Math.min(360, Math.max(45, Math.floor(timeMs / 6))),
        threads: Math.min(background ? 1 : 2, threads), hash, priority, nodes: config.nodeLimit }
      const preferred = await humanPolicy(channel, board, { ...resources, ...basis, elo }, modelEngine, valid)
      if (!valid()) throw Error('cancelled')
      const objective = await search({ ...basis, engine: scoringEngine, multiPv: 3 })
      const best = objective.lines[0]
      if (best && preferred.length && !expedited()) {
        const choices = []
        for (const move of preferred.slice(0, background ? 3 : 5)) {
          if (!valid() || expedited()) break
          const line = objective.lines.find(row => row.pv[0] === move.uci) ??
            (await search({ ...basis, engine: scoringEngine, multiPv: 1, roots: [move.uci] })).lines[0]
          if (line?.pv[0] === move.uci) choices.push({ ...move, loss: objectiveLoss(best, line), score: displayScore(line) })
        }
        if (!valid()) throw Error('cancelled')
        if (!expedited()) {
          const selected = humanChoice(board, config, modelEngine, scoringEngine, choices, best.pv[0], best.mate != null && best.mate > 0 && elo >= 1900)
          return { ...selected, decision: { ...selected.decision, engine, auxiliary: scoringEngine === engine ? undefined : scoringEngine,
            personalityMethod: selected.decision.source === 'human' ? 'human' : 'fallback', baselineMove: preferred[0].uci,
            character: config.profile }, key, book: { kind: hasBook ? 'out' : 'engine' } } satisfies TurnChoice
        }
      }
    } catch (error) {
      if (!valid() || String(error).includes('cancelled')) throw Error('cancelled')
    }
  }
  const styled = !max && !immediate && !coldStart && config.policy !== 'strong' &&
    (Boolean(personality(config.profile, config.personality)) || (config.diversity ?? 0) > 0)
  const guard = entry?.adapter === 'maia3' && config.humanGuard && !max && !immediate && !background && !coldStart
  const result = await search({
    engine, entry: entry && nativeOptions ? { ...entry, options: nativeOptions } : entry,
    fen: game.fen, moves, depth: Math.min(depth, target?.depth ?? Infinity, background ? 12 : Infinity), priority, nodes: config.nodeLimit,
    maximum: max, coldStart, infinite: ultimate && config.ultimate === 'unlimited' && !config.minutes && !immediate && !background,
    timeMs: immediate ? Math.min(timeMs, 100) : background ? Math.min(timeMs, 300) : timeMs,
    multiPv: styled ? 6 : guard ? 4 : 1, threads: background ? 1 : threads, hash: background ? 16 : hash,
    elo: engine === 'maia' ? max ? 1900 : model : max ? undefined :
      numericTarget ? numericTarget.elo : target?.skill == null && (engine !== 'stockfish' || elo >= 1320) ? elo : undefined,
    skill: !max ? target?.skill ?? (!numericTarget && elo < 1320 ? Math.round(Math.max(0, (elo - 900) / 105)) : undefined) : undefined,
  }, false)
  if (!valid()) throw Error('cancelled')
  if (!expedited() && valid() && config.targetElo == null && config.opponent && !config.opponent.human && !max && !immediate && config.opponent.auxiliary &&
    config.opponent.auxiliary !== engine && result.bestMove && getEngine(config.opponent.auxiliary)?.adapter === 'uci') {
    const basis = { engine: config.opponent.auxiliary, fen: game.fen, moves, depth: Math.min(depth, 13), timeMs: Math.max(40, Math.min(190, timeMs / 4)),
      multiPv: 1, threads: 1, hash: 16, priority }
    try {
      const reference = (await search(basis)).lines[0]
      if (!valid()) throw Error('cancelled')
      if (reference && !expedited() && reference.pv[0] !== result.bestMove) {
        const candidate = (await search({ ...basis, roots: [result.bestMove] })).lines[0]
        if (valid() && !expedited() && candidate?.pv[0] === result.bestMove && objectiveLoss(reference, candidate) > (config.maxLoss ?? 150)) {
          return { uci: reference.pv[0], key, book: { kind: hasBook ? 'out' : 'engine' },
            decision: { engine, auxiliary: basis.engine, source: 'guard', allowedLoss: config.maxLoss ?? 150,
              considered: [{ uci: reference.pv[0], score: displayScore(reference), loss: 0 },
                { uci: candidate.pv[0], score: displayScore(candidate), loss: objectiveLoss(reference, candidate) }],
              evidence: ['Вспомогательный движок отклонил исходный ход'] } } satisfies TurnChoice
        }
      }
    } catch (error) {
      if (!valid() || String(error).includes('cancelled')) throw Error('cancelled')
    }
  }
  if (guard && !expedited() && valid() && result.bestMove) {
    const check = { fen: game.fen, moves, depth: 14, timeMs: 160, multiPv: 1, threads: 1, hash: 16, priority }
    const reference = (await search(check)).lines[0]
    const preferred = [...new Set([result.bestMove, ...result.lines.map(line => line.pv[0])])]
      .filter(uci => board.moves({ verbose: true }).some(move => move.lan === uci))
    if (reference) {
      const allowedLoss = config.maxLoss ?? 110
      const considered: NonNullable<ChoiceEvidence['considered']> = []
      for (const uci of preferred) {
        if (!valid()) throw Error('cancelled')
        if (expedited()) break
        const candidate = (await search({ ...check, roots: [uci] })).lines[0]
        if (candidate?.pv[0] === uci) {
          const loss = objectiveLoss(reference, candidate)
          considered.push({ uci, score: displayScore(candidate), loss })
          if (loss <= allowedLoss) return { uci, key, book: { kind: hasBook ? 'out' : 'engine' },
            decision: { engine, auxiliary: 'stockfish', model: 'Maia-3 5M', source: 'guard', considered, allowedLoss, loss,
              evidence: ['Кандидат Maia-3 прошёл проверку оценки Stockfish'] } } satisfies TurnChoice
        }
      }
      if (!expedited()) return { uci: reference.pv[0], key, book: { kind: hasBook ? 'out' : 'engine' },
        decision: { engine, auxiliary: 'stockfish', model: 'Maia-3 5M', source: 'guard', allowedLoss,
          considered: [...considered, { uci: reference.pv[0], score: displayScore(reference), loss: 0 }],
          evidence: ['Проверенные кандидаты Maia-3 превысили предел потери оценки'] } } satisfies TurnChoice
    }
  }
  let auxiliary: string | undefined
  const hasComparableLines = !['maia','maia3'].includes(entry?.adapter ?? '') && result.lines.length > 1
  let evaluation = hasComparableLines ? result.lines : []
  if (styled && !hasComparableLines && result.bestMove && !expedited() && valid() && remaining > 3200 &&
    (config.opponent?.auxiliary || personality(config.profile, config.personality))) {
    const support = getEngine(config.opponent?.auxiliary ?? 'stockfish')
    auxiliary = support?.adapter === 'uci' && !support.disabled ? support.id : 'stockfish'
    if (auxiliary !== engine) {
      try {
        const basis = { engine: auxiliary, fen: game.fen, moves, depth: Math.min(depth, 12), timeMs: Math.min(180, timeMs),
          multiPv: 6, threads: 1, hash: 24, priority }
        if (support?.disabled) throw Error('Вспомогательный движок отключён.')
        evaluation = (await search(basis)).lines
        if (!evaluation.some(row => row.pv[0] === result.bestMove) && valid() && !expedited()) {
          const baseline = (await search({ ...basis, multiPv: 1, roots: [result.bestMove] })).lines[0]
          if (baseline?.pv[0] === result.bestMove) evaluation.push(baseline)
        }
      } catch (error) { if (!valid() || String(error).includes('cancelled')) throw Error('cancelled'); evaluation = [] }
    }
  }
  const lines = evaluation.filter(row => {
    if (!visits || !['anti', 'rare'].includes(config.policy ?? '') || !styled) return true
    if (row.pv[0] === result.bestMove || row === evaluation[0]) return true
    if (objectiveLoss(evaluation[0], row) > (config.maxLoss ?? 110)) return false
    return (visits.moves[row.pv[0]] ?? 0) < (visits.moves[result.bestMove ?? ''] ?? 0)
  })
  const alternate = styled && !personality(config.profile, config.personality) && ['anti', 'rare'].includes(config.policy ?? '') && lines.length > 1 && Math.random() < (config.diversity ?? 0) / 100 ?
    weightedChoice(lines, line => 1 / (1 + (visits?.moves[line.pv[0]] ?? 0)) ** 2)?.pv[0] : undefined
  const baselineAvailable = !auxiliary || lines.some(line => line.pv[0] === result.bestMove)
  const evidence = styled && lines.length > 1 && baselineAvailable ? styleCandidates(board, lines, config, result.bestMove) : undefined
  const uci = expedited() ? result.bestMove ?? result.lines[0]?.pv[0] ?? null : alternate ??
    (evidence ? selectStyleMove(lines, config, evidence) ?? result.bestMove : result.bestMove)
  const chosen = (lines.length ? lines : result.lines).find(line => line.pv[0] === uci)
  const traits = uci && moveTraits(board, uci)
  const nativeApplied = nativeStyle && result.personalityApplied
  const decision: ChoiceEvidence = { engine, source: evidence ? 'style' : 'engine', auxiliary: evidence ? auxiliary : undefined, character: config.profile,
    baselineMove: result.bestMove,
    personalityMethod: character && !max ? nativeApplied ? 'native' : evidence ? auxiliary ? 'hybrid' : 'multipv' : 'fallback' : undefined,
    options: lines.length || result.lines.length, loss: chosen && lines[0] ? objectiveLoss(lines[0], chosen) : undefined,
    allowedLoss: evidence?.limit, considered: evidence?.candidates.map(({ weight: _weight, ...row }) => row) ??
      result.lines.map(line => ({ uci: line.pv[0], score: displayScore(line) })),
    recovery: result.recovered ? 'Получен bestmove после остановки по таймауту' : undefined,
    model: entry?.adapter === 'maia' ? 'Maia ' + model : entry?.adapter === 'maia3' ? 'Maia-3 5M' : undefined,
    styleFit: evidence?.candidates.find(row => row.uci === uci)?.fit ?? (styled && traits ? Math.round(stylePreference(style, traits)) : undefined), evidence: config.opponent?.human ?
      ['Для этого хода использован доступный ответ движка'] :
      ultimate ? ['Прямой поиск Stockfish 19 без Elo-ограничения', ...(result.lines[0]?.mate != null && result.lines[0].mate > 0 ? ['Движок объявил форсированный мат'] : [])] : undefined }
  const top = result.lines[0]
  if (ultimate && top && score(top) <= 0) {
    const available = claimReason(board)
    const draws = available ? [] : intendedDraws(board)
    const intended = draws.find(row => row.move.lan === uci) ?? draws[0]
    if (available || intended) return { uci: available ? null : intended.move.lan, key, draw: available || intended.reason,
      decision: { ...decision, evidence: ['Поиск и правила позволяют зафиксировать ничью'] }, book: { kind: 'engine' } }
  }
  return { uci, key, decision, book: { kind: hasBook ? 'out' : 'engine' } } satisfies TurnChoice
}

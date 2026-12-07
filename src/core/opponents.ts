import { Chess, type Color } from 'chess.js'
import { defaultConfig, newGame, profiles } from './game'
import { play, START, validatePosition, values } from './chess'
import { weightedChoice } from './opening-book'
import type { EngineEntry, Game, GameConfig, Style } from './types'
import type { Adaptation, ChoiceEvidence, OpponentCategory, OpponentLaunch, OpponentPolicy, OpponentProfile, PolicyMove, RepertoireRule, StudyPhase } from './opponent-types'
import { characterFit, personalityFeatures, personalityAxes } from './personalities'

export const opponentCategories: Record<OpponentCategory, string> = {
  beginner: 'Для начинающих', club: 'Любительские', human: 'Человекоподобные', tactical: 'Тактические',
  positional: 'Позиционные', aggressive: 'Агрессивные', defensive: 'Защитные', unpredictable: 'Непредсказуемые',
  classic: 'Классические', strong: 'Максимальная сила', custom: 'Пользовательские',
}
export const adaptationLabels: Record<Adaptation, string> = {
  fixed: 'Фиксированная', soft: 'Мягкая адаптация', progressive: 'Постепенное усложнение', skill: 'Тренировка навыка',
}
export const phases: Record<StudyPhase, string> = { opening: 'Дебют', middle: 'Миттельшпиль', end: 'Эндшпиль' }
export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
export function availableOpponentEngine(entry: EngineEntry) {
  return !entry.disabled && Boolean(entry.exe || ['stockfish','maia'].includes(entry.id)) &&
    (!entry.managed || !entry.diagnostic?.error && Boolean(entry.qualified || entry.diagnostic?.moves?.length))
}

export function makeOpponent(name = 'Мой соперник', category: OpponentCategory = 'custom', config: Partial<GameConfig> = {}, id: string = crypto.randomUUID()): OpponentProfile {
  return { id, name, category, config: { ...defaultConfig, diversity: 35, maxLoss: 150, ...config },
    policy: { id, name, auxiliary: 'stockfish', human: category === 'human', adapt: 'fixed', focus: 'middle',
      repertoire: { w: { mode: 'any', depth: 20, antiRepeat: true, weights: {} }, b: { mode: 'any', depth: 20, antiRepeat: true, weights: {} } } },
    favorite: false, updated: Date.now() }
}

export function libraryOpponents(entries: EngineEntry[]) {
  const preset = (id: OpponentCategory, profile: string, engine = 'stockfish', more: Partial<GameConfig> = {}) =>
    makeOpponent(profile, id, { engine, profile, ...profiles[profile], ...more }, 'lab-' + id)
  return [
    preset('beginner', 'Новичок'), preset('club', 'Любитель'), preset('human', 'Человекоподобный',
      entries.some(row => row.id === 'maia3' && availableOpponentEngine(row)) ? 'maia3' : 'maia'),
    preset('tactical', 'Тактик'), preset('positional', 'Позиционный игрок'), preset('aggressive', 'Агрессор'),
    preset('defensive', 'Защитник'), preset('unpredictable', 'Хаос', 'stockfish', { policy: 'rare', diversity: 85, bookGuard: 65 }),
    makeOpponent('Слабый человекоподобный', 'human', { engine: 'maia', profile: 'Человекоподобный', difficulty: 1, elo: 1100 }, 'lab-human-beginner'),
    makeOpponent('Начинающий агрессор', 'aggressive', { profile: 'Агрессор', difficulty: 1, elo: 1150 }, 'lab-aggressive-beginner'),
    makeOpponent('Сильный агрессивный', 'aggressive', { profile: 'Агрессор', difficulty: 5, elo: 2250, maxLoss: 65 }, 'lab-aggressive-expert'),
    preset('strong', 'Максимальная сила', 'stockfish', { max: true, policy: 'strong', diversity: 0 }),
    ...entries.filter(row => ['Classic','Lightweight'].includes(row.category ?? '') && availableOpponentEngine(row))
      .map(row => makeOpponent(row.name, 'classic', { engine: row.id, max: true, policy: 'strong' }, 'lab-classic-' + row.id)),
  ].map(row => row.category === 'unpredictable' ? { ...row, policy: { ...row.policy, repertoire: {
    w: { ...row.policy.repertoire.w, mode: 'surprise' }, b: { ...row.policy.repertoire.b, mode: 'surprise' },
  } } } : row)
}

export function strengthRange(entry?: EngineEntry) {
  if (!entry) return
  if (entry.adapter === 'maia') return { min: 1100, max: 1900, unit: 'уровни модели Maia' }
  if (entry.adapter === 'maia3') return { min: 0, max: 5000, unit: 'вход SelfElo Maia-3' }
  const options = entry.diagnostic?.identity?.options ?? []
  const elo = options.find(option => /^UCI_Elo$/i.test(option.name))
  if (elo?.min != null && elo.max != null && options.some(option => /^UCI_LimitStrength$/i.test(option.name))) {
    return { min: elo.min, max: elo.max, unit: 'UCI Elo' }
  }
  const skill = options.find(option => /^Skill Level$/i.test(option.name))
  if (skill?.min != null && skill.max != null) return { min: skill.min, max: skill.max, unit: 'Skill Level' }
  return entry.calibratedStrength
}

export function internalTarget(profile: OpponentProfile, entries: EngineEntry[]) {
  const engine = entries.find(row => row.id === profile.config.engine)
  const range = strengthRange(engine)
  if (profile.config.max || !engine) return
  if (engine.id === 'stockfish') return { value: profile.config.elo, unit: 'шкала настроек Stockfish' }
  if (range && range.unit !== 'Skill Level' && profile.config.elo >= range.min && profile.config.elo <= range.max) {
    return { value: profile.config.elo, unit: range.unit }
  }
}

export function chooseOpponent(rows: OpponentProfile[], entries: EngineEntry[], options: {
  category?: OpponentCategory; favorite?: boolean; bounds?: [number, number]; unit?: string;
}, random = Math.random) {
  const eligible = rows.filter(row => entries.some(entry => entry.id === row.config.engine && availableOpponentEngine(entry)) &&
    (!options.category || row.category === options.category) && (!options.favorite || row.favorite) &&
    (!options.bounds || (() => {
      const strength = internalTarget(row, entries)
      return strength && strength.unit === options.unit && strength.value >= options.bounds[0] && strength.value <= options.bounds[1]
    })()))
  return eligible[Math.floor(random() * eligible.length)]
}

export function adjustStrength(profile: OpponentProfile, games: Game[], loss: { count: number; errors: number; accuracy: number },
  controlMinutes: number, entries: EngineEntry[]) {
  const current = profile.config.elo
  if (profile.policy.adapt === 'fixed') return { elo: current }
  if (!internalTarget(profile, entries)) return { elo: current, reason: 'Для этого соперника нет подтверждённой шкалы настройки силы.' }
  const comparable = games.filter(game => game.outcome && game.outcome.reason !== 'Партия прервана' &&
    !game.imported && !game.unrated && game.mode !== 'engines' && game.mode !== 'manual' &&
    !game.training && game.config.opponent?.id === profile.id &&
    (Boolean(game.config.minutes) === Boolean(controlMinutes)) &&
    (!controlMinutes || game.config.minutes >= controlMinutes / 2 && game.config.minutes <= controlMinutes * 2))
    .sort((a, b) => b.updated - a.updated).slice(0, 12)
  if (comparable.length < 3) return { elo: current, reason: 'Нужно ещё ' + (3 - comparable.length) + ' завершённых партий с этим соперником и сопоставимым временем.' }
  const points = comparable.reduce((sum, game) => sum + (game.outcome?.winner ? Number(game.outcome.winner === game.config.player) : .5), 0)
  const hinted = comparable.filter(game => (game.hintsUsed ?? 0) > 0).length
  const rate = points / comparable.length
  const difficulty = comparable.reduce((sum, game) => sum + game.config.elo, 0) / comparable.length
  const accuracy = loss.count >= 5 ? (loss.accuracy - 75) * .003 - loss.errors / loss.count * .22 : 0
  const signal = rate - .5 + accuracy - hinted / comparable.length * .12 + clamp((difficulty - current) / 1600, -.12, .12)
  const scale = profile.policy.adapt === 'progressive' ? 230 : profile.policy.adapt === 'skill' ? 150 : 130
  const previous = comparable[0].config.elo
  const delta = profile.policy.adapt === 'progressive' ? Math.max(0, Math.round(signal * scale)) : Math.round(signal * scale)
  const bounded = clamp(clamp(current + delta, previous - 70, previous + 70), current - 180, current + 180)
  const engine = entries.find(row => row.id === profile.config.engine)
  const range = strengthRange(engine)
  const elo = engine?.adapter === 'maia' ? clamp(Math.round((bounded - 1100) / 200) * 200 + 1100, 1100, 1900) :
    range && range.unit !== 'Skill Level' && engine?.id !== 'stockfish' ? clamp(bounded, range.min, range.max) : clamp(bounded, 800, 3500)
  return { elo, reason: comparable.length + ' партий · ' + points.toLocaleString('ru-RU') + ' очк. · с подсказками ' + hinted +
    (loss.count >= 5 ? ' · точность ' + loss.accuracy.toFixed(0) + '% по ' + loss.count + ' ходам' : '') +
    ' · прежняя настройка ' + previous + ' · выбранная ' + elo }
}

export function prepareOpponent(profile: OpponentProfile, base: GameConfig, state: { games: Game[]; reviews: { id: string; moves: {
  color: Color; accuracy: number; loss: number; phase: StudyPhase }[] }[]; entries: EngineEntry[] }, concealed = false) {
  const relevant = new Map(state.games.filter(game => game.config.opponent?.id === profile.id && game.outcome &&
    game.outcome.reason !== 'Партия прервана' && !game.unrated && !game.training && !game.imported &&
    Boolean(game.config.minutes) === Boolean(base.minutes) &&
    (!base.minutes || game.config.minutes >= base.minutes / 2 && game.config.minutes <= base.minutes * 2))
    .map(game => [game.id, game.config.player]))
  const reviewed = state.reviews.filter(review => relevant.has(review.id)).flatMap(review => review.moves.filter(move =>
    move.color === relevant.get(review.id) && (profile.policy.adapt !== 'skill' || move.phase === profile.policy.focus)))
  const strength = adjustStrength(profile, state.games, { count: reviewed.length, errors: reviewed.filter(move => move.loss >= 180).length,
    accuracy: reviewed.reduce((sum, move) => sum + move.accuracy, 0) / Math.max(1, reviewed.length) }, base.minutes, state.entries)
  return { ...structuredClone(profile.config), player: base.player, minutes: base.minutes, increment: base.increment,
    elo: strength.elo, engineName: state.entries.find(entry => entry.id === profile.config.engine)?.name,
    nativeOptions: { ...state.entries.find(entry => entry.id === profile.config.engine)?.options },
    opponent: { ...structuredClone(profile.policy), id: profile.id, name: profile.name, concealed, adjustment: strength.reason } } satisfies GameConfig
}

export function launchOpponent(launch: OpponentLaunch, now = Date.now()): Game {
  const game = newGame(launch.config, launch.fen ?? START, now)
  if (game.outcome) throw Error('В стартовой позиции партия уже завершена.')
  if (launch.clockBonus) game.clock[launch.clockBonus.color] += launch.clockBonus.minutes * 60_000
  const training = launch.training && { ...launch.training, startClock: launch.clockBonus ? { ...game.clock } : undefined }
  return { ...game, mode: launch.mode, paused: false, anchor: now, training, unrated: Boolean(training) || undefined }
}

export function oddsFen(beneficiary: Color, pieces: 'p' | 'pp' | 'n' | 'b' | 'r') {
  const board = new Chess()
  const weaker = beneficiary === 'w' ? 'b' : 'w'
  const rank = weaker === 'w' ? '1' : '8'
  const pawns = weaker === 'w' ? '2' : '7'
  const square = { p: ['f' + pawns], pp: ['f' + pawns, 'b' + pawns], n: ['b' + rank], b: ['c' + rank], r: ['a' + rank] }[pieces]
  for (const cell of square) board.remove(cell as import('chess.js').Square)
  const fields = board.fen().split(' ')
  if (pieces === 'r') fields[2] = fields[2].replace(weaker === 'w' ? 'Q' : 'q', '') || '-'
  return validatePosition(fields.join(' ')).fen()
}

export function moveTraits(board: Chess, uci: string) {
  const child = new Chess(board.fen())
  const move = play(child, uci)
  if (!move) return
  const replies = child.moves({ verbose: true })
  const exchange = !!move.captured && replies.some(reply => reply.to === move.to && reply.captured)
  const exposed = replies.some(reply => reply.to === move.to && reply.captured) && !child.isAttacked(move.to, move.color)
  const sacrifice = exposed ? Math.max(0, values[move.piece] - (move.captured ? values[move.captured] : 0)) : 0
  const central = move.piece === 'p' && ('de'.includes(move.from[0]) || 'de'.includes(move.to[0]))
  const development = /^[nb]$/.test(move.piece) && move.from[1] === (move.color === 'w' ? '1' : '8')
  return { move, exchange, sacrifice, central, development, forcing: child.inCheck(), mobility: replies.length }
}

export function stylePreference(style: Style, traits: NonNullable<ReturnType<typeof moveTraits>>, activity = 0) {
  return (style.aggression - 50) * (Number(traits.forcing) * .8 + Number(!!traits.move.captured) * .25) +
    (style.exchange - 50) * Number(traits.exchange) +
    (style.openness - 50) * (Number(traits.central) - Number(traits.move.piece === 'p' && traits.mobility < 17) * .3) +
    (style.sacrifice - 50) * Math.min(1, traits.sacrifice / 3) + Number(traits.development) * activity
}

export function humanChoice(board: Chess, config: GameConfig, model: string, engine: string, candidates: readonly (PolicyMove & { loss: number; score?: string })[],
  best: string, forced: boolean, random = Math.random) {
  if (forced) return { uci: best, decision: { engine, model, source: 'guard', evidence: ['Приоритет подтверждённой матовой линии'] } as ChoiceEvidence }
  const ceiling = Math.min(config.maxLoss ?? 170, 35 + config.style.risk * 1.4 + clamp((1900 - config.elo) / 18, 0, 65))
  const naturalOptions = candidates.filter(row => row.rank <= 4 && row.loss <= 45).length
  const sharp = naturalOptions <= 1 && candidates.some(row => row.loss >= 90)
  const rows = candidates.flatMap(row => {
    const traits = moveTraits(board, row.uci)
    if (!traits || row.loss > ceiling) return []
    const fit = stylePreference(config.style, traits, 4) + characterFit(config, personalityFeatures(board, row.uci,
      { index: row.rank - 1, probability: row.probability }))
    const penalty = Math.max(.004, .023 - config.style.mistakes / 6500 - (sharp ? .003 : 0))
    const prior = row.probability == null ? -Math.log(row.rank) : Math.log(Math.max(1e-8, row.probability))
    return [{ ...row, fit, log: prior + fit / 60 - row.loss * penalty, traits }]
  }).sort((a, b) => b.log - a.log)
  const top = rows[0]
  const picked = top && random() * 100 < (config.diversity ?? 0)
    ? weightedChoice(rows, row => Math.exp(row.log - top.log), random) : top
  if (!picked) return { uci: best, decision: { engine, model, source: 'guard', evidence: ['Кандидаты модели превысили допустимую потерю или не получили оценку'] } as ChoiceEvidence }
  const evidence = [picked.traits.forcing && 'Шах', picked.traits.exchange && 'Доступен ответный размен', picked.traits.central && 'Пешечный ход в центре',
    picked.traits.sacrifice > 0 && 'Фигура остаётся под легальным взятием', sharp && 'Мало естественных продолжений с небольшой потерей'].filter(Boolean) as string[]
  return { uci: picked.uci, decision: { engine, model, source: 'human', rank: picked.rank, probability: picked.probability,
    loss: picked.loss, options: candidates.length, styleFit: Math.round(picked.fit), evidence, allowedLoss: ceiling,
    considered: candidates.map(row => ({ uci: row.uci, score: row.score, loss: row.loss, probability: row.probability,
      fit: rows.find(option => option.uci === row.uci)?.fit })) } as ChoiceEvidence }
}

export function movePhase(board: Chess, ply: number): StudyPhase {
  const pieces = board.board().flat().filter(piece => piece && !['p','k'].includes(piece.type)).length
  return pieces <= 6 ? 'end' : ply < 20 && pieces >= 10 ? 'opening' : 'middle'
}

export function describeChoice(decision: ChoiceEvidence) {
  const source = { engine: 'Ответ основного движка', style: 'Выбор с учётом характера', book: 'Дебютная книга',
    human: 'Политика Maia с проверкой оценки', guard: 'Предпочтение шахматной оценки' }[decision.source]
  return [source, decision.engine, decision.character, decision.auxiliary ? 'анализатор ' + decision.auxiliary : '', decision.model,
    decision.rank == null ? '' : 'ранг ' + decision.rank,
    decision.probability == null ? '' : 'политика модели ' + (decision.probability * 100).toFixed(1) + '%',
    decision.loss == null ? '' : 'потеря ' + decision.loss + ' сп.',
    decision.styleFit == null ? '' : 'скоринг характера ' + decision.styleFit,
    decision.bookCount == null ? '' : 'вес книги ' + decision.bookCount, ...(decision.evidence ?? [])].filter(Boolean).join(' · ')
}

export function importOpponent(text: string, entries: EngineEntry[]) {
  if (text.length > 1_500_000) throw Error('Конфигурация превышает 1,5 МБ.')
  const data = JSON.parse(text)
  const config = data?.config
  const policy = data?.policy
  if (typeof data?.name !== 'string' || !data.name.trim() || !config || !policy ||
    !entries.some(row => row.id === config.engine && availableOpponentEngine(row))) throw Error('Нужны название и доступный основной движок.')
  const row = makeOpponent(data.name.trim().slice(0, 80))
  const number = (raw: unknown, fallback: number, min: number, max: number) =>
    typeof raw === 'number' && Number.isFinite(raw) ? clamp(Math.round(raw), min, max) : fallback
  const style = Object.fromEntries(Object.entries(row.config.style).map(([key, value]) => [key, number(config.style?.[key], value, 0, 100)])) as Style
  const strings = (value: unknown, allowed: string[], fallback: string) => typeof value === 'string' && allowed.includes(value) ? value : fallback
  row.config = { ...row.config, engine: config.engine, elo: number(config.elo, 1600, 800, 3500),
    max: config.max === true, style, profile: strings(config.profile, Object.keys(profiles), row.config.profile),
    timePolicy: config.timePolicy === 'clock' ? 'clock' : 'fixed', diversity: number(config.diversity, 35, 0, 100),
    maxLoss: number(config.maxLoss, 150, 0, 450), bookGuard: number(config.bookGuard, 0, 0, 350),
    depth: number(config.depth, 15, 1, 35), think: number(config.think, 850, 40, 30000),
    threads: number(config.threads, 2, 1, 32), hash: number(config.hash, 64, 16, 4096) }
  if (typeof config.profile === 'string' && config.profile.length <= 60) row.config.profile = config.profile
  if (config.personality && typeof config.personality === 'object') {
    row.config.personality = Object.fromEntries(Object.keys(personalityAxes).map(axis => [axis, number(config.personality[axis], 0, -100, 100)]))
  }
  if (config.pace && ['instant','fast','human','measured','custom'].includes(config.pace.mode)) {
    const min = number(config.pace.min, 0, 0, 5000)
    row.config.pace = { mode: config.pace.mode, min, max: number(config.pace.max, min, min, 5000) }
  }
  row.policy = { ...row.policy, auxiliary: entries.some(entry => entry.id === policy.auxiliary && availableOpponentEngine(entry)) ? policy.auxiliary : '',
    human: policy.human === true, adapt: strings(policy.adapt, Object.keys(adaptationLabels), 'fixed') as Adaptation,
    focus: strings(policy.focus, Object.keys(phases), 'middle') as StudyPhase }
  if (policy.book && typeof policy.book === 'object' && !Array.isArray(policy.book)) {
    row.policy.book = Object.fromEntries(Object.entries(policy.book).slice(0, 2400).flatMap(([position, raw]) => {
      if (!/^standard\|[a-zA-Z0-9/ -]{12,90}$/.test(position) || !Array.isArray(raw)) return []
      return [[position, raw.slice(0, 218).filter(item => item && typeof item.uci === 'string' && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(item.uci) &&
        Number.isSafeInteger(item.count) && item.count > 0 && item.count <= 100000).map(({ uci, count }) => ({ uci, count }))]]
    }))
  }
  for (const color of ['w','b'] as const) {
    const book = policy.repertoire?.[color]
    if (!book) continue
    const weights = book.weights && typeof book.weights === 'object' ? Object.fromEntries(Object.entries(book.weights).slice(0, 500)
      .filter(([key, value]) => /^[a-zA-Z0-9_-]{1,100}$/.test(key) && Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 20)) as Record<string, number> : {}
    const sources = ['random','aggressive','positional','gambits','unusual','personal','anti','adaptive','weighted']
    const additional = Array.isArray(book.additional) ? [...new Set<string>(book.additional.filter((item: unknown) =>
      typeof item === 'string' && sources.includes(item)))].slice(0, 6) : undefined
    row.policy.repertoire[color] = { mode: strings(book.mode, ['any','surprise', ...sources, ...(row.policy.book ? ['archive'] : [])], 'any'),
      depth: number(book.depth, 20, 0, 60), antiRepeat: book.antiRepeat === true, weights, additional }
  }
  return row
}

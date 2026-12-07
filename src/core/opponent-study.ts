import { Chess, type Color } from 'chess.js'
import { play, replay } from './chess'
import { engineSearch, stopEngine } from './engine'
import { positionKey } from './opening-book'
import { clamp, makeOpponent, movePhase, moveTraits } from './opponents'
import { identifyOpening, loadOpenings, openingIndex, openingName, accuracy } from './study'
import { inspectPosition } from './position-report'
import { objectiveLoss } from './human-moves'
import { useLab } from './store'
import type { Game, MoveReview } from './types'
import type { PlayerSample, SampleQuality, StudyPhase } from './opponent-types'

export const ownPlayer = '__local_player__'
export function readArchive(text: string) {
  return new Promise<Game[]>((resolve, reject) => {
    const worker = new Worker(new URL('./import-worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }: MessageEvent<{ games?: Game[]; error?: string }>) => {
      worker.terminate()
      if (data.games) resolve(data.games)
      else reject(Error(data.error ?? 'Не удалось разобрать PGN.'))
    }
    worker.onerror = () => { worker.terminate(); reject(Error('Ошибка процесса импорта PGN.')) }
    worker.postMessage(text)
  })
}

export function playerNames(games: Game[]) {
  return [...new Set(games.filter(game => game.imported).flatMap(game => [game.headers?.White, game.headers?.Black])
    .filter((name): name is string => Boolean(name?.trim() && name !== '?')).map(name => name.trim()))].sort()
}

const takeSide = (game: Game, player: string) => player === ownPlayer && !game.imported && game.mode !== 'engines' && game.mode !== 'manual' ?
  game.config.player : !game.imported ? undefined : game.headers?.White?.trim() === player ? 'w' : game.headers?.Black?.trim() === player ? 'b' : undefined

export function dated(game: Game) {
  if (!game.imported) return game.created
  const date = (game.headers?.UTCDate ?? game.headers?.Date ?? '').replaceAll('.', '-')
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(date + 'T12:00:00') : Number.NaN
}

function clockAtMove(game: Game, i: number, side: Color, previous: number | undefined) {
  if (!game.imported) return { seconds: game.plies[i].spent / 1000, next: undefined }
  const note = game.pgn?.notes.find(row => row.branch === 'main' && row.ply === i + 1)
  if (!note?.clock) return { seconds: undefined, next: undefined }
  const remaining = game.plies[i].clock[side] / 1000
  const control = /^(\d+)(?:\+(\d+))?$/.exec(game.headers?.TimeControl ?? '')
  const before = previous ?? (i < 2 && control ? Number(control[1]) : undefined)
  const spent = before != null && control ? before + Number(control[2] ?? 0) - remaining : undefined
  return { seconds: spent != null && spent >= 0 ? spent : undefined, next: remaining }
}

export async function studyPlayer(games: Game[], player: string, options: { evaluate: boolean; signal: AbortSignal; progress: (label: string) => void }) {
  const unique = new Map<string, { game: Game; side: Color }>()
  for (const game of games) {
    const side = takeSide(game, player)
    if (side && game.plies.length) unique.set(side + '|' + game.fen + '|' + game.plies.map(ply => ply.uci).join(' '), { game, side })
  }
  const selected = [...unique.values()].slice(0, 300)
  if (!selected.length) throw Error('В выборке нет партий выбранного игрока с ходами.')
  const catalog = openingIndex(await loadOpenings().catch(() => []))
  const sample: PlayerSample = { label: player === ownPlayer ? 'Мои партии' : player, games: selected.length, moves: 0, byColor: { w: 0, b: 0 },
    openings: { w: [], b: [] }, structure: [], captures: 0, exchanges: 0, checks: 0, development: 0,
    clockSamples: 0, phases: { opening: 0, middle: 0, end: 0 }, book: {}, style: { ...makeOpponent().config.style } }
  const openingCounts = { w: new Map<string, number>(), b: new Map<string, number>() }
  const structures = new Map<string, number>()
  const clock: number[] = []
  const quality: Record<StudyPhase | 'advantage' | 'complex', { loss: number; accuracy: number }[]> = {
    opening: [], middle: [], end: [], advantage: [], complex: [],
  }
  const tasks: { game: Game; ply: number; phase: StudyPhase; complex: boolean }[] = []
  const saved = new Map(useLab.getState().reviews.map(row => [row.id, row]))
  function record(step: Pick<MoveReview, 'loss' | 'accuracy' | 'score'>, phase: StudyPhase, side: Color, complex: boolean) {
    quality[phase].push(step)
    if (step.score * (side === 'w' ? 1 : -1) >= 100) quality.advantage.push(step)
    if (complex) quality.complex.push(step)
  }
  let central = 0
  let bookSize = 0
  for (const { game, side } of selected) {
    options.signal.throwIfAborted()
    sample.byColor[side]++
    const name = identifyOpening(game, catalog)
    if (name) openingCounts[side].set(openingName(name), (openingCounts[side].get(openingName(name)) ?? 0) + 1)
    const board = new Chess(game.fen)
    let prior: number | undefined
    const review = saved.get(game.id)
    for (const [i, ply] of game.plies.entries()) {
      const owned = board.turn() === side
      const phase = owned ? movePhase(board, i) : 'opening'
      const key = owned && i < 30 ? positionKey(board) : ''
      const complex = owned && (board.inCheck() || board.moves({ verbose: true }).filter(row => row.captured || /[+#]/.test(row.san)).length >= 4)
      const move = play(board, ply.uci)
      if (!move || !owned) continue
      sample.moves++; sample.phases[phase]++
      const spent = clockAtMove(game, i, side, prior)
      prior = spent.next
      if (spent.seconds != null) clock.push(spent.seconds)
      if (move.captured) {
        sample.captures++
        if (board.moves({ verbose: true }).some(reply => reply.to === move.to && reply.captured)) sample.exchanges++
      }
      if (board.inCheck()) sample.checks++
      if (move.piece === 'p' && 'de'.includes(move.from[0])) central++
      if (phase === 'opening' && /^[nb]$/.test(move.piece) && move.from[1] === (side === 'w' ? '1' : '8')) sample.development++
      if (key && (sample.book[key] || bookSize < 2400)) {
        if (!sample.book[key]) { sample.book[key] = []; bookSize++ }
        const rows = sample.book[key]
        const row = rows.find(row => row.uci === move.lan)
        if (row) row.count++
        else rows.push({ uci: move.lan, count: 1 })
      }
      if (i % 6 <= 1) {
        const report = inspectPosition(board)
        const structure = side === 'w' ? report.white : report.black
        for (const [label, present] of [['Проходные', structure.passed.length], ['Изолированные', structure.isolated.length],
          ['Сдвоенные', structure.doubledFiles.length]] as const) {
          if (present) structures.set(label, (structures.get(label) ?? 0) + 1)
        }
      }
      const step = review?.moves[i]
      if (step?.move === move.lan) record(step, phase, side, complex)
      else if (options.evaluate) tasks.push({ game, ply: i, phase, complex })
    }
  }
  const summarize = (map: Map<string, number>) => [...map].sort((a, b) => b[1] - a[1]).slice(0, 8)
  sample.openings = { w: summarize(openingCounts.w).map(([name, games]) => ({ name, games })),
    b: summarize(openingCounts.b).map(([name, games]) => ({ name, games })) }
  sample.structure = summarize(structures).map(([name, count]) => ({ name, count }))
  sample.clockSamples = clock.length
  sample.averageSeconds = clock.length ? clock.reduce((a, b) => a + b, 0) / clock.length : undefined
  const abort = () => stopEngine('imitation')
  options.signal.addEventListener('abort', abort, { once: true })
  try {
    const count = Math.min(tasks.length, 30)
    for (let i = 0; i < count; i++) {
      options.signal.throwIfAborted()
      options.progress('Stockfish · ' + (i + 1) + '/' + count)
      const { game, ply, phase, complex } = tasks[Math.floor(i * tasks.length / count)]
      const moves = game.plies.slice(0, ply).map(row => row.uci)
      const board = replay(game.fen, moves)
      const move = game.plies[ply].uci
      const basis = { fen: game.fen, moves, depth: 10, timeMs: 115, threads: 1, hash: 16, multiPv: 1 }
      const top = (await engineSearch('imitation', basis)).lines[0]
      options.signal.throwIfAborted()
      if (!top) continue
      const line = top.pv[0] === move ? top : (await engineSearch('imitation', { ...basis, roots: [move] })).lines[0]
      if (!line || line.pv[0] !== move) continue
      const loss = objectiveLoss(top, line)
      record({ loss, accuracy: accuracy(loss), score: (top.centipawns ?? 0) * (board.turn() === 'w' ? 1 : -1) }, phase, board.turn(), complex)
    }
  } finally { options.signal.removeEventListener('abort', abort) }
  sample.quality = {}
  for (const [key, rows] of Object.entries(quality) as [keyof typeof quality, typeof quality.opening][]) {
    if (rows.length) sample.quality[key] = { count: rows.length, averageLoss: rows.reduce((sum, row) => sum + row.loss, 0) / rows.length,
      blunders: rows.filter(row => row.loss >= 180).length,
      averageAccuracy: rows.reduce((sum, row) => sum + row.accuracy, 0) / rows.length } satisfies SampleQuality
  }
  const measured = [...quality.opening, ...quality.middle, ...quality.end]
  const shrink = Math.min(1, sample.moves / 200)
  const adjust = (raw: number) => Math.round(clamp(50 + raw * shrink, 5, 95))
  sample.style = { ...sample.style, aggression: adjust((sample.checks + sample.captures * .35) / sample.moves * 240 - 25),
    exchange: adjust(95 * sample.exchanges / Math.max(1, sample.captures) - 45), openness: adjust(380 * central / sample.moves - 25),
    ...(measured.length >= 5 ? { mistakes: Math.round(clamp(measured.filter(row => row.loss >= 100).length / measured.length * 100, 0, 90)) } : {}) }
  return sample
}

export function imitationProfile(sample: PlayerSample, model: string) {
  const name = 'Имитация · ' + sample.label
  const profile = makeOpponent(name, 'human', { engine: model, style: sample.style, profile: 'Человекоподобный' })
  return { ...profile, category: 'custom' as const, sample, policy: {
    ...profile.policy, book: sample.book, repertoire: {
      w: { ...profile.policy.repertoire.w, mode: 'archive', depth: 30 }, b: { ...profile.policy.repertoire.b, mode: 'archive', depth: 30 },
    },
  } }
}

export function practicePositions(games: Game[], side: Color, kind: 'swindle' | 'convert') {
  return games.flatMap(game => {
    const report = useLab.getState().reviews.find(row => row.id === game.id)
    return (report?.moves ?? []).filter(move => move.color !== side && move.mate == null &&
      (kind === 'swindle' ? move.score * (side === 'w' ? 1 : -1) <= -130 : move.score * (side === 'w' ? 1 : -1) >= 130))
      .flatMap(move => {
        const uci = game.plies[move.ply - 1]?.uci
        if (!uci || !moveTraits(new Chess(move.fen), uci)) return []
        const board = replay(game.fen, game.plies.slice(0, move.ply).map(ply => ply.uci))
        if (board.isGameOver()) return []
        return [{ fen: board.fen(), cp: move.score, label: (game.title ?? game.headers?.Event ?? 'Партия') + ' · полуход ' + move.ply }]
      })
  }).slice(0, 60)
}

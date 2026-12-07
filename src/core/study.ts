import { Chess, type Color, type Move, type Square } from 'chess.js'
import { automaticOutcome, fenKey, replay, START } from './chess'
import { engineSearch, score, type Channel } from './engine'
import type { Attempt, EngineLine, Game, Label, MoveReview, Opening, Puzzle, Review } from './types'
import { targetStrength } from './difficulty'

export const themes: Record<string, string> = {
  mateIn1: 'Мат в 1 ход', mateIn2: 'Мат в 2 хода', mateIn3: 'Мат в 3 хода', mateIn4: 'Мат в 4 хода', mateIn5: 'Мат в 5+ ходов',
  fork: 'Вилка и двойной удар', pin: 'Связка', discoveredAttack: 'Вскрытое нападение', doubleCheck: 'Двойной шах',
  deflection: 'Отвлечение', attraction: 'Завлечение', advantage: 'Выигрыш материала', crushing: 'Решающий перевес',
  intermezzo: 'Промежуточный ход', sacrifice: 'Жертва', endgame: 'Эндшпиль', hangingPiece: 'Висячая фигура',
  promotion: 'Превращение', skewer: 'Сквозной удар', defensiveMove: 'Защита', mixed: 'Любая тема',
}
export const openingStyles = ['Открытые', 'Полуоткрытые', 'Закрытые', 'Гамбитные', 'Агрессивные', 'Позиционные', 'Универсальные']

export function openingCategories(o: Opening) {
  const categories = [o.moves[0] === 'e2e4' ? o.moves[1] === 'e7e5' ? 'Открытые' : 'Полуоткрытые' : 'Закрытые']
  if (/gambit|countergambit/i.test(o.name)) categories.push('Гамбитные', 'Агрессивные')
  else if (/sicilian|attack|benoni|king.s indian|dragon/i.test(o.name)) categories.push('Агрессивные')
  else if (/slav|queen.s indian|catalan|london|english|caro.kann/i.test(o.name)) categories.push('Позиционные')
  else categories.push('Универсальные')
  return categories
}

const families: [RegExp, string, string, string][] = [
  [/sicilian/i, 'Чёрные атакуют центр пешкой c, сохраняя асимметрию и полузакрытую линию c.', 'Проверьте, можно ли брать пешку e4: отставание в развитии делает такое взятие рискованным.', 'После …d6 и …g6 белые часто готовят длинную рокировку и атаку пешками h и g.'],
  [/italian/i, 'Белые выводят слона на c4 и давят на f7, затем решают, играть d4 сразу или подготовить его ходом c3.', 'Прежде чем идти Ng5, проверьте контрудар …d5 и защиту поля f7.', 'В защите двух коней после 4.Ng5 d5 5.exd5 взятие 5…Nxd5 допускает 6.Nxf7.'],
  [/queen.s gambit/i, 'Ход c4 заставляет чёрных решить, как поддерживать пешку d5 и когда развивать слона c8.', 'Раннее удержание пешки c4 может стоить темпов и открыть диагонали на ферзевом фланге.', 'В принятом гамбите после 3.e3 b5 4.a4 c6 5.axb5 cxb5 6.Qf3 атакует ладью a8.'],
  [/french/i, 'Чёрные готовят …d5. После e5 типичные подрывы базы пешечной цепи — …c5 и …f6.', 'Без своевременного подрыва центра белые получают пространство, а слон c8 остаётся пассивным.', 'При развитии ферзя на b6 следите за давлением на d4 и b2 одновременно.'],
  [/caro.kann/i, 'Белые борются за пространство, чёрные выводят слона c8 до …e6 и подрывают цепь ходом …c5.', 'Проверьте, успеваете ли развить слона до блокировки пешкой e6.', 'В варианте Адванс учитывайте темп h4–h5 против слона f5.'],
]
export function openingGuide(o: Opening) {
  return families.find(([pattern]) => pattern.test(o.name))?.slice(1) as string[] | undefined
}

const russianFamilies: [RegExp, string][] = [
  [/^Sicilian Defense/i, 'Сицилианская защита'], [/^Italian Game/i, 'Итальянская партия'],
  [/^Queen.s Gambit Declined/i, 'Отказанный ферзевый гамбит'], [/^Queen.s Gambit Accepted/i, 'Принятый ферзевый гамбит'],
  [/^Queen.s Gambit/i, 'Ферзевый гамбит'], [/^French Defense/i, 'Французская защита'],
  [/^Caro.Kann Defense/i, 'Защита Каро — Канн'], [/^Ruy Lopez/i, 'Испанская партия'],
  [/^English Opening/i, 'Английское начало'], [/^Scotch Game/i, 'Шотландская партия'],
  [/^King.s Indian Defense/i, 'Староиндийская защита'], [/^Nimzo.Indian Defense/i, 'Защита Нимцовича'],
  [/^Slav Defense/i, 'Славянская защита'], [/^London System/i, 'Лондонская система'],
  [/^King.s Gambit/i, 'Королевский гамбит'], [/^Vienna Game/i, 'Венская партия'],
  [/^Scandinavian Defense/i, 'Скандинавская защита'], [/^Catalan Opening/i, 'Каталонское начало'],
  [/^Pirc Defense/i, 'Защита Пирца — Уфимцева'], [/^Petrov.s Defense/i, 'Русская партия'],
]
export function openingName(o: Opening, russian = true) {
  if (!russian) return o.name
  const entry = russianFamilies.find(([pattern]) => pattern.test(o.name))
  return entry ? o.name.replace(...entry) : o.name
}

let openingData: Promise<Opening[]> | undefined
let puzzleData: Promise<Puzzle[]> | undefined
export function loadOpenings() {
  return openingData ??= fetch('/data/openings.json').then(response => {
    if (!response.ok) throw new Error('Не удалось открыть библиотеку дебютов.')
    return response.json() as Promise<Opening[]>
  }).catch(error => { openingData = undefined; throw error })
}
export function loadPuzzles() {
  return puzzleData ??= fetch('/data/puzzles.json').then(response => {
    if (!response.ok) throw new Error('Не удалось открыть базу задач.')
    return response.json() as Promise<Puzzle[]>
  }).catch(error => { puzzleData = undefined; throw error })
}

export function openingIndex(openings: Opening[]) {
  return new Map(openings.filter(opening => !opening.custom).map(o => [o.key, o]))
}

export function identifyOpening(game: Game, index: Map<string, Opening>) {
  if (game.fen !== START || !index.size) return
  const moves = replay(game.fen, game.plies.slice(0, 40).map(p => p.uci)).history({ verbose: true })
  for (let i = moves.length - 1; i >= 0; i--) {
    const result = index.get(fenKey(moves[i].after))
    if (result) return result
  }
}

export function dailyPuzzle(puzzles: Puzzle[], now = new Date()) {
  const start = Date.UTC(2025, 0, 1)
  const day = Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - start) / 86_400_000)
  const pool = puzzles.filter(p => p.rating >= 1150 && p.rating <= 1650)
  return pool[((day * 997 % pool.length) + pool.length) % pool.length]
}

export function seriesRating(attempts: Attempt[]) {
  let rating = 1200
  for (const event of [...attempts].sort((a, b) => a.at - b.at)) {
    const expectation = 1 / (1 + 10 ** ((event.rating - rating) / 400))
    rating += 28 * ((event.success ? event.hinted ? 0.65 : 1 : 0) - expectation)
  }
  return Math.round(rating)
}

export function classify(loss: number, best: boolean): Label {
  if (best) return 'Лучший ход'
  if (loss < 15) return 'Отличный ход'
  if (loss < 50) return 'Хороший ход'
  if (loss < 100) return 'Неточность'
  if (loss < 200) return 'Ошибка'
  return 'Грубая ошибка'
}

export function accuracy(loss: number) {
  return Math.round(100 * Math.exp(-Math.max(0, loss) / 260) * 10) / 10
}

export function reviewMove(board: Chess, move: Move,
  before: EngineLine, after: EngineLine, ply: number): MoveReview {
  const best = before.pv[0] ?? move.lan
  const loss = best === move.lan ? 0 : Math.max(0, score(before) + score(after))
  const turnSign = move.color === 'w' ? -1 : 1
  const nonPawns = board.board().flat().filter(p => p && !['p', 'k'].includes(p.type)).length
  const reply = after.pv[0] ?? ''
  const victim = reply ? board.get(reply.slice(2, 4) as Square) : undefined
  const missedMate = (before.mate ?? 0) > 0 && (after.mate === null || after.mate > 0)
  const materialRisk = loss >= 80 && victim?.color === move.color && ['q', 'r', 'b', 'n'].includes(victim.type)
  const notes = [
    best === move.lan ? 'Stockfish предпочитает этот ход.' :
      'Потеря оценки относительно лучшего варианта: ' + loss + ' сп.',
    missedMate ? 'В лучшей линии был форсированный мат, сыгранный ход его упускает.' :
      after.mate !== null ? 'В расчёте движка есть форсированный мат.' : '',
    victim?.color === move.color && victim.type !== 'k' ? 'В основном варианте соперник может взять фигуру на ' + reply.slice(2, 4) + '.' : '',
  ]
  return { ply, fen: move.before, move: move.lan, san: move.san, color: move.color, loss,
    label: classify(loss, best === move.lan), best, score: score(after) * turnSign,
    mate: after.mate === null ? null : after.mate * turnSign, accuracy: accuracy(loss),
    phase: nonPawns <= 5 ? 'end' : ply <= 20 && nonPawns >= 10 ? 'opening' : 'middle',
    note: notes.filter(Boolean).join(' '), missedMate, materialRisk,
    bestLine: before.pv, bestScore: score(before),
  }
}

export async function evaluate(fen: string, moves: string[], depth: number, timeMs: number, multiPv = 3, full = false, channel?: Channel) {
  const board = replay(fen, moves)
  const terminal = automaticOutcome(board)
  if (terminal) return { bestMove: null, lines: [{ depth, pv: [], centipawns: terminal.winner ? null : 0, mate: terminal.winner ? 0 : null }] }
  return engineSearch(channel ?? (full ? 'full-analysis' : 'analysis'), { fen, moves, depth, timeMs, multiPv })
}

export async function reviewGame(id: string, fen: string, moves: string[], depth: number, stopped: () => boolean,
  progress: (n: number) => void, channel?: Channel): Promise<Review | undefined> {
  const board = replay(fen, moves)
  const history = board.history({ verbose: true })
  const report: MoveReview[] = []
  let previous = (await evaluate(fen, [], depth, 300, 1, true, channel)).lines[0]
  for (let i = 0; i < history.length && !stopped(); i++) {
    const move = history[i]
    const after = (await evaluate(fen, moves.slice(0, i + 1), depth, 300, 1, true, channel)).lines[0]
    if (!previous || !after) throw new Error('Движок не прислал оценку хода ' + (i + 1))
    const current = new Chess(move.after)
    const row = reviewMove(current, move, previous, after, i + 1)
    if (current.isCheckmate()) {
      row.score = move.color === 'w' ? 1000 : -1000
      row.loss = 0
      row.accuracy = 100
      row.label = 'Лучший ход'
      row.note = 'Ход завершает партию матом.'
    }
    report.push(row)
    previous = after
    progress(i + 1)
  }
  if (!stopped()) return { id, at: Date.now(), depth, moves: report }
}

export const average = (numbers: number[]) => numbers.length ? numbers.reduce((a, b) => a + b, 0) / numbers.length : undefined

export function gameStats(games: Game[], reviews: Review[], since = 0) {
  const completed = games.filter(g => !g.imported &&
    g.created >= since && g.outcome && g.outcome.reason !== 'Партия прервана').sort((a, b) => a.created - b.created)
  const changed = (g: Game) => g.intervened || g.plies.some(ply => ply.source === 'override' || ply.source === 'expedited')
  const interventions = completed.filter(changed)
  const actual = completed.filter(g => g.mode !== 'manual' && g.mode !== 'engines' && !changed(g))
  let rating = 1200
  let wins = 0, losses = 0, draws = 0
  const reviewed: MoveReview[] = []
  const curve = actual.map((game, index) => {
    const result = game.outcome?.winner === undefined ? 0.5 : game.outcome.winner === game.config.player ? 1 : 0
    if (result === 1) wins++
    else if (result === 0) losses++
    else draws++
    const rated = eligibleForRating(game)
    if (rated) rating += 24 * (result - 1 / (1 + 10 ** ((game.config.elo - rating) / 400)))
    const moves = reviews.find(r => r.id === game.id)?.moves.filter(move => move.color === game.config.player) ?? []
    reviewed.push(...moves)
    return { number: index + 1, at: game.created, rating: Math.round(rating), accuracy: average(moves.map(move => move.accuracy)) }
  })
  return { games: actual, interventions, wins, losses, draws, rated: actual.some(eligibleForRating), rating: Math.round(rating),
    curve, accuracy: average(reviewed.map(move => move.accuracy)), reviewed, meanDuration: average(actual.map(g => g.elapsed)),
    byColor: (color: Color) => actual.filter(g => g.config.player === color),
  }
}

export function eligibleForRating(game: Game) {
  return !game.imported && !game.unrated && !game.parent && (!game.mode || game.mode === 'versus') &&
    ['stockfish', 'maia'].includes(game.config.engine) && !game.config.max && game.fen === START &&
    (game.config.targetElo == null || targetStrength({
      id: game.config.engine, adapter: game.config.engine === 'maia' ? 'maia' : 'uci', name: game.config.engine,
      options: {}, disabled: false,
    }, game.config.targetElo).strict) && !game.intervened &&
    !game.plies.some(ply => ply.source === 'override' || ply.source === 'expedited')
}

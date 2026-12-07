import { Chess, type Color, type Move } from 'chess.js'
import { replay, play, opposite, automaticOutcome } from '../core/chess'
import { engineSearch, score, stopEngine, type Channel } from '../core/engine'
import { movePhase, moveTraits } from '../core/opponents'
import { moveReasons } from '../core/position-report'
import { openingIndex, identifyOpening, loadOpenings } from '../core/study'
import { classifyMove } from './classify'
import { detectBrilliant } from './brilliant'
import { wdlFromCp, expectedResult } from './wdl'
import { moveAccuracy, averageLoss, criticalCount } from './accuracy'
import { criticalMoments } from './critical'
import type {
  Alternative, CriticalMoment, GameReview, MoveCategory, MoveTrait, ReviewedMove,
  ReviewBudget, ReviewPreset, ReviewSummary, Wdl,
} from './types'
import type { EngineLine } from '../core/types'

// ---------------------------------------------------------------------------
// Полный разбор партии (Game Review 2.0). Развивает существующий анализатор:
// переиспользует engineSearch, moveTraits, movePhase и moveReasons.
// ---------------------------------------------------------------------------

export const reviewPresets: Record<ReviewPreset, ReviewBudget> = {
  fast: { depth: 12, timeMs: 260, multiPv: 3, threads: 2, hash: 64 },
  standard: { depth: 16, timeMs: 480, multiPv: 4, threads: 4, hash: 128 },
  deep: { depth: 20, timeMs: 900, multiPv: 5, threads: 6, hash: 256 },
  maximum: { depth: 24, timeMs: 2000, multiPv: 6, threads: 8, hash: 256 },
  custom: { depth: 16, timeMs: 480, multiPv: 4, threads: 4, hash: 128 },
}

export const presetNames: Record<ReviewPreset, string> = {
  fast: 'Быстрый', standard: 'Стандартный', deep: 'Глубокий', maximum: 'Максимальный', custom: 'Пользовательский',
}

/** Оценка линии с точки зрения белых (маты обрабатываются явно). */
function whiteScore(line: EngineLine, sideToMove: Color): number {
  if (line.mate !== null) {
    const whiteMates = sideToMove === 'w' ? line.mate > 0 : line.mate < 0
    return whiteMates ? 1000 : -1000
  }
  return (line.centipawns ?? 0) * (sideToMove === 'w' ? 1 : -1)
}

/** WDL с точки зрения ходившего (маты обрабатываются явно). */
function moverWdl(line: EngineLine, perspective: 'mover' | 'opponent'): Wdl {
  if (line.mate !== null) {
    const moverWins = perspective === 'mover' ? line.mate > 0 : line.mate < 0
    return moverWins ? { win: 1, draw: 0, loss: 0 } : { win: 0, draw: 0, loss: 1 }
  }
  const cp = perspective === 'mover' ? (line.centipawns ?? 0) : -(line.centipawns ?? 0)
  return wdlFromCp(cp)
}

/** Признаки хода для классификации и объяснений. */
function traitsOf(board: Chess, move: Move, alternatives: Alternative[], loss: number): MoveTrait[] {
  const traits: MoveTrait[] = []
  const detail = moveTraits(board, move.lan)
  if (move.captured) traits.push('capture')
  if (move.isKingsideCastle() || move.isQueensideCastle()) traits.push('castle')
  if (move.promotion) traits.push('promotion')
  if (move.piece === 'n' || move.piece === 'b') {
    const fromRank = move.from[1] === (move.color === 'w' ? '1' : '8')
    if (fromRank) traits.push('development')
  }
  const child = new Chess(board.fen())
  play(child, move.lan)
  if (child.isCheckmate()) traits.push('mate')
  else if (child.inCheck()) traits.push('check')
  // Жертва: материал уменьшился, но ход сильный.
  const materialLoss = detail?.sacrifice ?? 0
  if (materialLoss > 0 && loss <= 20) traits.push('sacrifice')
  // Тихий ход: без взятия и шаха.
  if (!move.captured && !child.inCheck()) traits.push('quiet')
  return traits
}

/** Сложность нахождения лучшего хода (0..1). */
function complexityOf(alternatives: Alternative[], maiaRank?: number): number {
  if (maiaRank != null) return Math.max(0, Math.min(1, (maiaRank - 1) / 4))
  const strong = alternatives.filter(alt => alt.loss <= 40).length
  return Math.max(0, Math.min(1, 1 - (strong - 1) / 3))
}

export type ReviewOptions = {
  id: string
  fen: string
  moves: string[]
  budget: ReviewBudget
  preset: ReviewPreset
  stopped: () => boolean
  progress: (done: number, total: number) => void
  channel?: Channel
  maia?: boolean
}

export async function reviewGameV2(options: ReviewOptions): Promise<GameReview | undefined> {
  const { id, fen, moves, budget, preset, stopped, progress, channel, maia } = options
  const board = replay(fen, moves)
  const history = board.history({ verbose: true })
  const total = history.length
  const reviewed: ReviewedMove[] = []
  const channelName: Channel = channel ?? 'full-analysis'
  const openingCatalog = fen.startsWith('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR') ? await loadOpenings().catch(() => []) : []
  const openingIdx = openingIndex(openingCatalog)
  let engineName = 'Stockfish 19'

  for (let i = 0; i < total && !stopped(); i++) {
    const move = history[i]
    const position = new Chess(move.before)

    // Оценка позиции до хода (MultiPV — альтернативы) и после хода.
    const beforeResult = await engineSearch(channelName, { fen, moves: moves.slice(0, i), depth: budget.depth, timeMs: budget.timeMs, multiPv: budget.multiPv, threads: budget.threads, hash: budget.hash })
    if (!beforeResult.lines[0]) throw new Error('Движок не прислал оценку хода ' + (i + 1))
    // После хода позиция может быть терминальной (мат/пат) — обрабатываем явно.
    const afterBoard = replay(fen, moves.slice(0, i + 1))
    const terminal = automaticOutcome(afterBoard)
    const opponent = opposite(move.color)
    let after: EngineLine
    if (terminal) {
      const whiteCp = terminal.winner ? (terminal.winner === 'w' ? 1000 : -1000) : 0
      after = { depth: budget.depth, centipawns: whiteCp * (opponent === 'w' ? 1 : -1), mate: null, pv: [] }
    } else {
      const afterResult = await engineSearch(channelName, { fen, moves: moves.slice(0, i + 1), depth: budget.depth, timeMs: budget.timeMs, multiPv: 1, threads: budget.threads, hash: budget.hash })
      if (!afterResult.lines[0]) throw new Error('Движок не прислал оценку после хода ' + (i + 1))
      engineName = afterResult.identity?.name ?? engineName
      after = afterResult.lines[0]
    }
    if (stopped()) return undefined

    const before = beforeResult.lines[0]
    const best = before.pv[0] ?? move.lan
    const playedIsBest = best === move.lan

    // Потеря оценки с точки зрения ходившего.
    const beforeMover = score(before)
    const afterMover = -score(after)
    const loss = playedIsBest ? 0 : Math.max(0, beforeMover - afterMover)

    // WDL и изменение ожидаемого результата.
    const wdlBefore = moverWdl(before, 'mover')
    const wdlAfter = moverWdl(after, 'opponent')
    const resultChange = Math.max(0, expectedResult(wdlBefore) - expectedResult(wdlAfter))

    // Оценка с точки зрения белых (для графика).
    const evalBefore = whiteScore(before, move.color)
    const evalAfter = whiteScore(after, opposite(move.color))

    // Альтернативы из MultiPV.
    const alternatives: Alternative[] = beforeResult.lines.map(line => {
      const cp = whiteScore(line, move.color)
      return {
        uci: line.pv[0] ?? '',
        san: line.pv[0] ? (() => { const b = new Chess(move.before); const m = play(b, line.pv[0]!); return m?.san ?? '' })() : '',
        score: cp,
        loss: line.pv[0] === best ? 0 : Math.max(0, whiteScore(before, move.color) - cp),
        wdl: moverWdl(line, 'mover'),
      }
    }).filter(alt => alt.uci)

    // Признаки хода.
    const traits = traitsOf(position, move, alternatives, loss)

    // Вынужденный ход: единственный легальный, либо все альтернативы явно хуже.
    const legalCount = position.moves().length
    const onlyStrong = alternatives.filter(alt => alt.loss <= 200).length <= 1
    const isForced = legalCount === 1 || (loss <= 20 && onlyStrong && alternatives.every(alt => alt.loss >= 200 || alt.uci === move.lan))

    // Теоретический ход: сыгранный ход совпадает с продолжением дебютной линии.
    const opening = fen.startsWith('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR')
      ? identifyOpening({ fen, plies: moves.slice(0, i).map(uci => ({ uci })) } as never, openingIdx) : undefined
    const isBook = Boolean(opening) && opening!.moves.length > i && opening!.moves[i] === move.lan && loss < 100

    // Ранг Maia (опционально, для сложности и двойной оценки).
    let maiaRank: number | undefined
    if (maia && !stopped()) {
      try {
        const maiaResult = await engineSearch(channelName, { engine: 'maia3', fen, moves: moves.slice(0, i), depth: Math.min(budget.depth, 6), timeMs: Math.min(budget.timeMs, 400), multiPv: 8, elo: 1500 })
        const rank = maiaResult.lines.findIndex(line => line.pv[0] === move.lan)
        if (rank >= 0) maiaRank = rank + 1
      } catch { /* Maia недоступна — сложность определяется по альтернативам. */ }
    }

    const complexity = complexityOf(alternatives, maiaRank)
    const brilliant = detectBrilliant({ loss, traits, complexity, maiaRank, alternatives, evalBefore, evalAfter, isForced, isBook })
    const category = classifyMove({ loss, wdlBefore, wdlAfter, resultChange, isBook, isForced, missedMate: !playedIsBest && (before.mate ?? 0) > 0 && (after.mate === null || after.mate > 0), complexity, brilliant: brilliant.length ? brilliant : undefined })

    const phase = movePhase(position, i + 1)
    const reasons = moveReasons(position, move.lan)
    const confidence: ReviewedMove['confidence'] = budget.depth >= 20 ? 'high' : budget.depth >= 14 ? 'medium' : 'low'

    const bestSan = (() => { const b = new Chess(move.before); const m = play(b, best); return m?.san ?? best })()

    const note = reasons?.lines.slice(0, 2).join(' ') ?? (playedIsBest
      ? 'Ход совпадает с рекомендацией движка.'
      : 'Потеря оценки ' + loss + ' сп. относительно лучшего продолжения.')

    reviewed.push({
      ply: i + 1, fen: move.before, move: move.lan, san: move.san, color: move.color, phase,
      best, bestSan, loss, category, evalBefore, evalAfter, wdlBefore, wdlAfter, resultChange,
      alternatives, complexity, maiaRank, traits, isBook, isForced,
      missedMate: !playedIsBest && (before.mate ?? 0) > 0 && (after.mate === null || after.mate > 0),
      brilliant: brilliant.length ? brilliant : undefined,
      depth: after.depth, budgetMs: budget.timeMs, engineName, confidence, note,
    })
    progress(i + 1, total)
  }

  if (stopped()) return undefined
  const summary = reviewSummary(reviewed)
  return { id, at: Date.now(), depth: budget.depth, preset, engineName, moves: reviewed, summary }
}

/** Сводка по партии (точность, потери, критические моменты). */
export function reviewSummary(moves: ReviewedMove[]): ReviewSummary {
  const side = (color: Color) => moves.filter(move => move.color === color)
  const acc = (list: ReviewedMove[]) => list.length ? moveAccuracy(averageLoss(list) ?? 0) : null
  const categoriesOf = (list: ReviewedMove[]) => list.reduce<Partial<Record<MoveCategory, number>>>((map, move) => {
    map[move.category] = (map[move.category] ?? 0) + 1
    return map
  }, {})

  return {
    accuracy: { white: acc(side('w')), black: acc(side('b')) },
    accuracyByPhase: {
      opening: { white: acc(side('w').filter(m => m.phase === 'opening')), black: acc(side('b').filter(m => m.phase === 'opening')) },
      middle: { white: acc(side('w').filter(m => m.phase === 'middle')), black: acc(side('b').filter(m => m.phase === 'middle')) },
      end: { white: acc(side('w').filter(m => m.phase === 'end')), black: acc(side('b').filter(m => m.phase === 'end')) },
    },
    avgLoss: { white: averageLoss(side('w')), black: averageLoss(side('b')) },
    blunders: { white: side('w').filter(m => m.category === 'blunder').length, black: side('b').filter(m => m.category === 'blunder').length },
    misses: { white: side('w').filter(m => m.category === 'miss').length, black: side('b').filter(m => m.category === 'miss').length },
    conversion: { white: acc(side('w').filter(m => m.wdlBefore.win >= 0.5)), black: acc(side('b').filter(m => m.wdlBefore.win >= 0.5)) },
    defense: { white: acc(side('w').filter(m => m.wdlBefore.loss >= 0.5)), black: acc(side('b').filter(m => m.wdlBefore.loss >= 0.5)) },
    categories: { white: categoriesOf(side('w')), black: categoriesOf(side('b')) },
    critical: criticalMoments(moves),
  }
}

export function stopReview(channel: Channel = 'full-analysis') {
  stopEngine(channel)
}

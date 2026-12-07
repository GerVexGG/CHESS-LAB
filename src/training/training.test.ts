import { describe, expect, it } from 'vitest'
import { Chess } from 'chess.js'
import { retrievability, intervalDays, initState, nextState, gradeFromOutcome, scheduleReview, FACTOR, DECAY } from './repetition'
import { openingGaps } from './gaps'
import { classifyMove, classifyErrors, ERROR_LOSS_THRESHOLD } from './errors'
import { computeSkills, skillsSummary } from './skills'
import { exerciseFromError, checkExerciseMove, skillForError } from './exercises'
import { generatePlan, dueCards, MIN_PLAN_MINUTES, MAX_PLAN_MINUTES } from './plan'
import type { Attempt, EndgameResult, Game, MoveReview, OpeningProgress, Review } from '../core/types'
import type { ClassifiedError, Exercise, ReviewCard } from './types'

const game = (over: Partial<Game> = {}): Game => ({
  id: 'g1', fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  plies: [{ uci: 'e2e4', spent: 1000, clock: { w: 180_000, b: 180_000 }, source: 'player' }], future: [], config: { player: 'w', engine: 'stockfish', elo: 1200, depth: 10, think: 300, threads: 1, hash: 16, minutes: 3, increment: 2, profile: '', style: { aggression: 0, exchange: 0, sacrifice: 0, openness: 0, risk: 0, mistakes: 0, speed: 0 }, max: false, repertoire: '' },
  paused: false, anchor: null, clock: { w: 180_000, b: 180_000 }, elapsed: 0, created: Date.now(), updated: Date.now(), favorite: false, tags: [], notes: '', mode: 'versus', ...over,
})

const move = (over: Partial<MoveReview> = {}): MoveReview => ({
  ply: 1, fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', move: 'e2e4', san: 'e4', color: 'w',
  loss: 120, label: 'Ошибка', best: 'd2d4', score: -120, mate: null, accuracy: 60, phase: 'middle', note: 'В основном варианте соперник может взять фигуру на e4.', ...over,
})

describe('FSRS-5 повторение', () => {
  it('вычисляет вероятность вспоминания по кривой забывания', () => {
    expect(retrievability(0, 10)).toBeCloseTo(1, 5)
    expect(retrievability(10, 10)).toBeLessThan(1)
    expect(retrievability(100, 10)).toBeLessThan(retrievability(10, 10))
    // R = (1 + FACTOR·t/S)^(−1/2)
    expect(retrievability(10, 10)).toBeCloseTo(Math.pow(1 + (FACTOR * 10) / 10, -DECAY), 5)
  })

  it('даёт разумный интервал и не выходит за границы', () => {
    expect(intervalDays(1)).toBeGreaterThanOrEqual(1)
    expect(intervalDays(1000)).toBeGreaterThan(intervalDays(1))
    expect(intervalDays(0.001)).toBeGreaterThanOrEqual(1)
  })

  it('обновляет состояние: «легко» растёт стабильность, «снова» снижает', () => {
    const initial = initState(3)
    const easy = nextState(initial, 5, 4)
    const fail = nextState(initial, 5, 1)
    expect(easy.stability).toBeGreaterThan(initial.stability)
    expect(fail.stability).toBeLessThan(initial.stability)
    expect(fail.difficulty).toBeGreaterThanOrEqual(1)
    expect(fail.difficulty).toBeLessThanOrEqual(10)
  })

  it('применяет краткосрочную стабильность при повторе до истечения суток', () => {
    const initial = initState(3)
    const now = 2 * 86_400_000
    const answer = { success: true, hinted: false, attempts: 1 }
    const sameDay = scheduleReview(initial, now - 60_000, answer, now)
    expect(sameDay.elapsedDays).toBe(0)
    expect(sameDay.state.stability).toBeCloseTo(3.173 * Math.exp(0.51655 * 0.6621), 8)
    expect(nextState(initial, 0, 1).stability).toBeCloseTo(3.173 * Math.exp(0.51655 * (0.6621 - 2)), 8)
  })

  it('переводит исход решения в оценку с учётом подсказок и попыток', () => {
    expect(gradeFromOutcome({ success: true, hinted: false, attempts: 1 })).toBe(3)
    expect(gradeFromOutcome({ success: true, hinted: true, attempts: 1 })).toBe(2)
    expect(gradeFromOutcome({ success: true, hinted: false, attempts: 2 })).toBe(2)
    expect(gradeFromOutcome({ success: false, hinted: false, attempts: 3 })).toBe(1)
  })

  it('назначает дату следующего повторения в будущем', () => {
    const now = Date.now()
    const result = scheduleReview(null, 0, { success: true, hinted: false, attempts: 1 }, now)
    expect(result.due).toBeGreaterThan(now)
    expect(result.interval).toBeGreaterThanOrEqual(1)
  })
})

describe('классификация ошибок', () => {
  it('пропускает незначительные ходы', () => {
    expect(classifyMove(game(), move({ loss: 10, materialRisk: false, missedMate: false }))).toBeUndefined()
  })

  it('определяет дебютную и эндшпильную ошибку по фазе', () => {
    expect(classifyMove(game(), move({ phase: 'opening' }))?.category).toBe('opening')
    expect(classifyMove(game(), move({ phase: 'end', loss: 60 }))?.category).toBe('endgame')
  })

  it('отмечает пропущенный форсированный мат как подтверждённый', () => {
    const result = classifyMove(game(), move({ missedMate: true, loss: 300 }))
    expect(result?.category).toBe('missedTactic')
    expect(result?.confirmed).toBe(true)
  })

  it('разделяет подтверждённую причину и приблизительные интерпретации', () => {
    const result = classifyMove(game(), move({ loss: 80, note: 'Соперник может взять фигуру. Возможен шах.' }))
    expect(result).toBeDefined()
    expect(result!.category).toBe('materialLoss')
    expect(result!.confirmed).toBe(false)
    expect(result!.approximate).toContain('kingSafety')
  })

  it('собирает ошибки только игрока по всем разборам', () => {
    const games = [game({ id: 'g1', outcome: { winner: 'b', reason: 'Мат' } })]
    const review: Review = { id: 'g1', at: 1, depth: 10, moves: [move({ color: 'w' }), move({ color: 'b', ply: 2 })] }
    const errors = classifyErrors(games, [review])
    expect(errors.length).toBe(1)
    expect(errors[0].color).toBe('w')
    expect(classifyErrors([game({ imported: true })], [review])).toEqual([])
    expect(classifyErrors([game({ mode: 'engines' })], [review])).toEqual([])
    expect(classifyErrors([], [review])).toEqual([])
    expect(classifyErrors(games, [{ ...review, moves: [move({ move: 'd2d4' })] }])).toEqual([])
  })
})

describe('карта навыков', () => {
  it('показывает пустые оценки при отсутствии данных', () => {
    const skills = computeSkills({ games: [], reviews: [], attempts: [], openings: [], endgames: [] })
    expect(skills).toHaveLength(11)
    expect(skills.every(skill => skill.score == null)).toBe(true)
    const summary = skillsSummary(skills)
    expect(summary.rated).toHaveLength(0)
    expect(summary.missing).toHaveLength(11)
  })

  it('вычисляет тактику по рейтингу задач и точность дебюта по разборам', () => {
    const attempts: Attempt[] = Array.from({ length: 10 }, (_, i) => ({ id: 'a' + i, puzzleId: 'p', at: Date.now(), success: true, hinted: false, seconds: 5, rating: 1200, themes: ['fork'] }))
    const games = [game({ outcome: { winner: 'w', reason: 'Мат' } })]
    const review: Review = { id: 'g1', at: 1, depth: 10, moves: [move({ phase: 'opening', loss: 90, accuracy: 80 })] }
    const skills = computeSkills({ games, reviews: [review], attempts, openings: [], endgames: [] })
    const tactics = skills.find(skill => skill.id === 'tactics')!
    expect(tactics.score).not.toBeNull()
    expect(tactics.sampleSize).toBeGreaterThan(0)
    const openings = skills.find(skill => skill.id === 'openings')!
    expect(openings.score).toBe(80)
    const pawns = skills.find(skill => skill.id === 'pawns')!
    expect(pawns.score).toBeNull()
    expect(pawns.level).toBe('none')
  })
})

describe('упражнения из собственных партий', () => {
  it('создаёт упражнение из ошибки', () => {
    const error: ClassifiedError = { ...move({ color: 'b', fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', move: 'g8f6', best: 'd7d5' }), gameId: 'g1', category: 'opening', approximate: [], confirmed: true, at: 1, gameLabel: 'Партия' }
    const exercise = exerciseFromError(game(), error)
    expect(exercise.kind).toBe('error')
    expect(exercise.fen).toBe(error.fen)
    expect(exercise.moves[0]).toBe('d7d5')
    expect(skillForError('opening')).toBe('openings')
  })

  it('принимает основной ход и равноценные варианты, отклоняет нелегальные', () => {
    const exercise: Exercise = { id: 'e', kind: 'error', fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', color: 'w', moves: ['e2e4'], alternatives: ['d2d4'], source: { kind: 'game', id: 'g', label: 'x' }, category: 'opening', skill: 'openings', explanation: '', created: 1, attempts: [] }
    expect(checkExerciseMove(exercise, 'e2e4')).toBe(true)
    expect(checkExerciseMove(exercise, 'd2d4')).toBe(true)
    expect(checkExerciseMove(exercise, 'e2e9')).toBe(false)
  })

  it('проверяет равноценный ход движком в пределах допуска', async () => {
    const exercise: Exercise = { id: 'e', kind: 'error', fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', color: 'w', moves: ['e2e4'], alternatives: [], source: { kind: 'game', id: 'g', label: 'x' }, category: 'opening', skill: 'openings', explanation: '', created: 1, attempts: [] }
    await expect(checkExerciseMove(exercise, 'g1f3', () => Promise.resolve(10))).resolves.toBe(true)
    await expect(checkExerciseMove(exercise, 'g1f3', () => Promise.resolve(300))).resolves.toBe(false)
    expect(checkExerciseMove(exercise, 'g1f3')).toBe(false)
  })
})

describe('план обучения', () => {
  it('формирует прозрачный стартовый план без данных', () => {
    const skills = computeSkills({ games: [], reviews: [], attempts: [], openings: [], endgames: [] })
    const plan = generatePlan(20, { skills, cards: [], errors: [], puzzles: [], openings: [], repertoireIds: new Set(), now: Date.now() })
    expect(plan.starter).toBe(true)
    expect(plan.segments.reduce((sum, s) => sum + s.minutes, 0)).toBe(20)
  })

  it('ограничивает длительность плана диапазоном 5–60 минут', () => {
    const skills = computeSkills({ games: [], reviews: [], attempts: [], openings: [], endgames: [] })
    expect(generatePlan(2, { skills, cards: [], errors: [], puzzles: [], openings: [], repertoireIds: new Set(), now: Date.now() }).minutes).toBe(MIN_PLAN_MINUTES)
    expect(generatePlan(500, { skills, cards: [], errors: [], puzzles: [], openings: [], repertoireIds: new Set(), now: Date.now() }).minutes).toBe(MAX_PLAN_MINUTES)
  })

  it('ставит повторение карточек первым при наличии просроченных', () => {
    const skills = computeSkills({ games: [], reviews: [], attempts: [], openings: [], endgames: [] })
    const card: ReviewCard = { id: 'c1', kind: 'error', refId: 'e1', label: 'x', state: { difficulty: 5, stability: 1 }, due: Date.now() - 1000, lastReview: 0, reps: 1, lapses: 0 }
    expect(dueCards([card]).length).toBe(1)
    const plan = generatePlan(30, { skills, cards: [card], errors: [], puzzles: [], openings: [], repertoireIds: new Set(), now: Date.now() })
    expect(plan.starter).toBe(false)
    expect(plan.segments[0].kind).toBe('review')
  })
})


describe('отклонения от репертуара', () => {
  const lines = [
    { id: '1', name: 'Линия 1', eco: 'A00', key: '', moves: ['e2e4', 'e7e5', 'g1f3'] },
    { id: '2', name: 'Линия 2', eco: 'A00', key: '', moves: ['e2e4', 'e7e5', 'f1c4'] },
  ]
  const ids = new Set(lines.map(line => line.id))
  function played(moves: string[]) {
    return game({ outcome: { reason: 'Мат' },
      plies: moves.map(uci => ({ uci, spent: 0, clock: { w: 0, b: 0 } })) })
  }

  it('разрешает несколько ходов репертуара и не считает ответы соперника ошибками', () => {
    expect(openingGaps([played(['e2e4', 'e7e5', 'f1c4']), played(['e2e4', 'c7c5', 'c2c3'])], lines, ids)).toEqual([])
    expect(openingGaps([played(['e2e4', 'e7e5', 'd2d3'])], lines, ids)).toMatchObject([
      { divergedAt: 3, expected: ['g1f3', 'f1c4'], games: ['g1'] },
    ])
  })
})

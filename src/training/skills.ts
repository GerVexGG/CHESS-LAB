import type { Attempt, Game, MoveReview, OpeningProgress, EndgameResult, Review } from '../core/types'
import { seriesRating } from '../core/study'
import { SKILLS, type SkillConfidence, type SkillId, type SkillInput, type SkillProfile } from './types'

// ---------------------------------------------------------------------------
// Оценка навыков только из реальных результатов партий и тренировок.
//
// Правила:
//  - Оценка 0..100. Если по навыку нет наблюдений, score = null и
//    интерфейс показывает информативное пустое состояние.
//  - Уверенность зависит от объёма и надёжности источников.
//  - «Свежая» оценка считается по последним наблюдениям, динамика — разница.
//  - Никаких выдуманных чисел: каждый навык указывает источники и размер выборки.
// ---------------------------------------------------------------------------

const clamp = (value: number, min = 0, max = 100) => Math.min(max, Math.max(min, value))
const average = (numbers: number[]) => numbers.length ? numbers.reduce((a, b) => a + b, 0) / numbers.length : undefined
const RECENT_WINDOW = 30 * 86_400_000

function confidence(sample: number, reliable: number, target = 20): number {
  if (sample <= 0) return 0
  // Достаточный объём приближает уверенность к «надёжности» источника.
  return clamp(reliable * Math.min(1, sample / target), 0, 1)
}

function level(confidence: number): SkillConfidence {
  if (confidence <= 0) return 'none'
  if (confidence < 0.35) return 'low'
  if (confidence < 0.6) return 'medium'
  return 'high'
}

/** Цвет игрока по партиям (исключены импорт, ручные и движковые партии). */
function playerColorByGame(games: Game[]): Map<string, 'w' | 'b'> {
  return new Map(
    games.filter(game => !game.imported && game.mode !== 'manual' && game.mode !== 'engines')
      .map(game => [game.id, game.config.player]),
  )
}

/** Ходы игрока из всех разборов (исключены импорт, ручные и движковые партии). */
export function ownMoves(games: Game[], reviews: Review[]) {
  const playerByGame = playerColorByGame(games)
  const moves: MoveReview[] = []
  for (const review of reviews) {
    const game = games.find(row => row.id === review.id)
    const color = playerByGame.get(review.id)
    if (!color) continue
    for (const move of review.moves) {
      if (move.color !== color) continue
      if (game?.plies[move.ply - 1]?.source === 'override') continue
      moves.push(move)
    }
  }
  return moves
}

/** Ходы игрока, сгруппированные по партиям (для фильтрации по результату). */
function ownMovesByGame(games: Game[], reviews: Review[]): Map<string, MoveReview[]> {
  const playerByGame = playerColorByGame(games)
  const result = new Map<string, MoveReview[]>()
  for (const review of reviews) {
    const game = games.find(row => row.id === review.id)
    const color = playerByGame.get(review.id)
    if (!game || !color) continue
    const list = result.get(game.id) ?? []
    for (const move of review.moves) {
      if (move.color !== color) continue
      if (game.plies[move.ply - 1]?.source === 'override') continue
      list.push(move)
    }
    if (list.length) result.set(game.id, list)
  }
  return result
}

/** Время ходов игрока по партиям с часами. */
function playerSpent(games: Game[]): number[] {
  const spent: number[] = []
  for (const game of games) {
    if (game.imported || game.mode === 'engines' || !game.config.minutes) continue
    const offset = game.config.player === 'w' ? 0 : 1
    game.plies.forEach((ply, i) => {
      if (i % 2 === offset && ply.source !== 'override' && ply.spent > 0) spent.push(ply.spent)
    })
  }
  return spent
}

interface SkillCompute {
  score: number | null
  confidence: number
  sampleSize: number
  evidence: string[]
  recent: number | null
  delta: number | null
  recommendations: string[]
}

/** Серия из последних наблюдений по дате. */
function recentSplit<T>(items: T[], at: (item: T) => number, now: number): { all: T[]; recent: T[] } {
  return { all: items, recent: items.filter(item => at(item) >= now - RECENT_WINDOW) }
}

const recommendationsFor: Record<SkillId, string[]> = {
  tactics: ['Тактические задачи по мотивам', 'Повторение ошибок из партий', 'Матовые комбинации'],
  openings: ['Дебютная практика по памяти', 'Заполнение пробелов репертуара', 'Изучение планов дебюта'],
  strategy: ['Позиционные задачи', 'Разбор планов в анализе', 'Изучение типовых структур'],
  attack: ['Атака на короля', 'Матовые задачи', 'Жертвы и инициатива'],
  defense: ['Защита худших позиций', 'Эндшпили на удержание ничьей', 'Поиск защиты в анализе'],
  endgames: ['Эндшпильные упражнения', 'Мат ферзём и ладьёй', 'Пешечные окончания'],
  conversion: ['Реализация перевеса', 'Техника эндшпиля', 'Практические позиции с перевесом'],
  calculation: ['Расчёт форсированных вариантов', 'Задачи на точность', 'Матовые комбинации в 3+ хода'],
  time: ['Тренировка на время', 'Блиц-задачи', 'Контроль времени в партиях'],
  kingSafety: ['Безопасность короля', 'Рокировка и укрытие', 'Защита от атак'],
  pawns: ['Пешечные структуры', 'Проходные и слабости', 'Пешечные окончания'],
}

function make(id: SkillId, compute: SkillCompute): SkillProfile {
  const meta = SKILLS.find(row => row.id === id)!
  return { id, name: meta.name, description: meta.description, ...compute, level: level(compute.confidence) }
}

/** Нормировка рейтинга задач (около 800–2400) в шкалу 0–100. */
function puzzleScore(rating: number) {
  return clamp((rating - 800) / 16)
}

export function computeSkills(input: SkillInput, now = Date.now()): SkillProfile[] {
  const { games, reviews, attempts, openings, endgames } = input
  const moves = ownMoves(games, reviews)
  const playerGames = games.filter(game => !game.imported && game.mode !== 'manual' && game.mode !== 'engines')
  const finished = playerGames.filter(game => game.outcome)
  const spent = playerSpent(games)

  const phaseMoves = (phase: MoveReview['phase']) => moves.filter(move => move.phase === phase)
  const tactical = (move: MoveReview) => move.missedMate || move.materialRisk || move.loss >= 100
  const accuracyOf = (list: MoveReview[]) => average(list.map(move => move.accuracy))

  // --- Тактика -----------------------------------------------------------
  const tacticalMoves = moves.filter(tactical)
  const tacticalAccuracy = accuracyOf(tacticalMoves)
  const tacticRating = attempts.length ? seriesRating(attempts) : undefined
  const tacticAttempts = recentSplit(attempts, a => a.at, now)
  const tacticRecentRating = tacticAttempts.recent.length >= 3 ? seriesRating(tacticAttempts.recent) : undefined
  const tactics = make('tactics', {
    score: tacticalAccuracy != null || tacticRating != null
      ? average([tacticalAccuracy, tacticRating != null ? puzzleScore(tacticRating) : undefined].filter((x): x is number => x != null))!
      : null,
    confidence: confidence(tacticalMoves.length + attempts.length, 0.9, 30),
    sampleSize: tacticalMoves.length + attempts.length,
    evidence: [
      tacticalMoves.length ? `Тактических ходов в разборах: ${tacticalMoves.length}, точность ${tacticalAccuracy!.toFixed(1)}%` : '',
      tacticRating != null ? `Рейтинг задач: ${tacticRating} по ${attempts.length} попыткам` : '',
    ].filter(Boolean),
    recent: tacticRecentRating != null ? puzzleScore(tacticRecentRating) : null,
    delta: tacticRecentRating != null && tacticRating != null ? puzzleScore(tacticRecentRating) - puzzleScore(tacticRating) : null,
    recommendations: recommendationsFor.tactics,
  })

  // --- Дебюты ------------------------------------------------------------
  const openingMoves = phaseMoves('opening')
  const openingAccuracy = accuracyOf(openingMoves)
  const openingReps = openings.filter(row => row.repertoire)
  const openingSuccess = openingReps.length ? (average(openingReps.map(row => row.successes / (row.successes + row.failures || 1))) ?? 0) * 100 : undefined
  const openings2 = make('openings', {
    score: openingAccuracy != null || openingSuccess != null
      ? average([openingAccuracy, openingSuccess].filter((x): x is number => x != null))!
      : null,
    confidence: confidence(openingMoves.length + openingReps.length * 3, 0.85, 20),
    sampleSize: openingMoves.length + openingReps.reduce((sum, row) => sum + row.successes + row.failures, 0),
    evidence: [
      openingMoves.length ? `Ходов в дебюте: ${openingMoves.length}, точность ${openingAccuracy!.toFixed(1)}%` : '',
      openingReps.length ? `Линий в репертуаре: ${openingReps.length}, повторено успешно ${openingReps.reduce((sum, row) => sum + row.successes, 0)}` : '',
    ].filter(Boolean),
    recent: null,
    delta: null,
    recommendations: recommendationsFor.openings,
  })

  // --- Стратегия (приблизительная, позиционные ходы миттельшпиля) --------
  const positional = moves.filter(move => move.phase === 'middle' && !tactical(move))
  const positionalAccuracy = accuracyOf(positional)
  const strategy = make('strategy', {
    score: positionalAccuracy ?? null,
    confidence: confidence(positional.length, 0.5, 40),
    sampleSize: positional.length,
    evidence: positional.length
      ? [`Позиционных ходов миттельшпиля: ${positional.length}, точность ${positionalAccuracy!.toFixed(1)}%`]
      : [],
    recent: null,
    delta: null,
    recommendations: recommendationsFor.strategy,
  })

  // --- Атака -------------------------------------------------------------
  const wonByMate = finished.filter(game => game.outcome?.reason === 'Мат' && game.outcome.winner === game.config.player).length
  const wins = finished.filter(game => game.outcome?.winner === game.config.player).length
  const attackRate = finished.length ? wonByMate / finished.length : undefined
  const attack = make('attack', {
    score: attackRate != null ? clamp(attackRate * 100) : null,
    confidence: confidence(finished.length, 0.4, 30),
    sampleSize: finished.length,
    evidence: [
      finished.length ? `Партий завершено: ${finished.length}, из них матом в вашу пользу ${wonByMate}` : '',
      wins ? `Побед всего: ${wins}` : '',
    ].filter(Boolean),
    recent: null,
    delta: null,
    recommendations: recommendationsFor.attack,
  })

  // --- Защита (приблизительная, точность в проигранных партиях) ----------
  const lostGameIds = new Set(finished.filter(game => game.outcome?.winner && game.outcome.winner !== game.config.player).map(game => game.id))
  const movesByGame = ownMovesByGame(games, reviews)
  const defenceList = [...lostGameIds].flatMap(id => movesByGame.get(id) ?? [])
  const defenceAccuracy = accuracyOf(defenceList)
  const defense = make('defense', {
    score: defenceAccuracy ?? null,
    confidence: confidence(defenceList.length, 0.4, 40),
    sampleSize: defenceList.length,
    evidence: defenceList.length
      ? [`Ходов в проигранных партиях: ${defenceList.length}, точность ${defenceAccuracy!.toFixed(1)}%`]
      : [],
    recent: null,
    delta: null,
    recommendations: recommendationsFor.defense,
  })

  // --- Эндшпили ----------------------------------------------------------
  const endMoves = phaseMoves('end')
  const endAccuracy = accuracyOf(endMoves)
  const endgameResults = endgames.filter(row => row.success).length
  const endgameSuccess = endgames.length ? endgameResults / endgames.length : undefined
  const endgames2 = make('endgames', {
    score: endAccuracy != null || endgameSuccess != null
      ? average([endAccuracy, endgameSuccess != null ? endgameSuccess * 100 : undefined].filter((x): x is number => x != null))!
      : null,
    confidence: confidence(endMoves.length + endgames.length, 0.85, 15),
    sampleSize: endMoves.length + endgames.length,
    evidence: [
      endMoves.length ? `Ходов в эндшпиле: ${endMoves.length}, точность ${endAccuracy!.toFixed(1)}%` : '',
      endgames.length ? `Эндшпильных заданий пройдено: ${endgameResults}/${endgames.length}` : '',
    ].filter(Boolean),
    recent: null,
    delta: null,
    recommendations: recommendationsFor.endgames,
  })

  // --- Реализация преимущества ------------------------------------------
  const conversionBlunders = endMoves.filter(move => move.loss >= 200).length
  const conversion = make('conversion', {
    score: endMoves.length ? clamp(100 - conversionBlunders / endMoves.length * 100) : null,
    confidence: confidence(endMoves.length, 0.4, 30),
    sampleSize: endMoves.length,
    evidence: endMoves.length
      ? [`Эндшпильных ходов: ${endMoves.length}, грубых ошибок ${conversionBlunders}`]
      : [],
    recent: null,
    delta: null,
    recommendations: recommendationsFor.conversion,
  })

  // --- Расчёт вариантов --------------------------------------------------
  const missedMates = moves.filter(move => move.missedMate).length
  const calcBase = tacticalAccuracy
  const calculation = make('calculation', {
    score: calcBase ?? null,
    confidence: confidence(tacticalMoves.length, 0.55, 30),
    sampleSize: tacticalMoves.length,
    evidence: [
      tacticalMoves.length ? `Точность в острых позициях: ${calcBase!.toFixed(1)}%` : '',
      missedMates ? `Упущенных форсированных матов: ${missedMates}` : '',
    ].filter(Boolean),
    recent: null,
    delta: null,
    recommendations: recommendationsFor.calculation,
  })

  // --- Управление временем -----------------------------------------------
  const timeLosses = finished.filter(game => game.outcome?.reason.includes('Время') && game.outcome.winner !== game.config.player).length
  const meanSpent = average(spent)
  const timeScore = spent.length
    ? clamp(100 - timeLosses * 20 - (meanSpent! < 1000 ? 15 : 0) - (meanSpent! > 45_000 ? 15 : 0))
    : null
  const time = make('time', {
    score: timeScore,
    confidence: confidence(spent.length, 0.5, 30),
    sampleSize: spent.length,
    evidence: [
      spent.length ? `Среднее время хода: ${(meanSpent! / 1000).toFixed(1)} с` : '',
      timeLosses ? `Поражений по времени: ${timeLosses}` : '',
    ].filter(Boolean),
    recent: null,
    delta: null,
    recommendations: recommendationsFor.time,
  })

  // --- Безопасность короля ----------------------------------------------
  const lostByMate = finished.filter(game => game.outcome?.reason === 'Мат' && game.outcome.winner !== game.config.player).length
  const kingSafety = make('kingSafety', {
    score: finished.length ? clamp(100 - lostByMate / finished.length * 100) : null,
    confidence: confidence(finished.length, 0.35, 40),
    sampleSize: finished.length,
    evidence: finished.length
      ? [`Партий завершено: ${finished.length}, из них матом против вас ${lostByMate}`]
      : [],
    recent: null,
    delta: null,
    recommendations: recommendationsFor.kingSafety,
  })

  // --- Пешечные структуры (источники в текущих данных отсутствуют) --------
  const pawns = make('pawns', {
    score: null,
    confidence: 0,
    sampleSize: 0,
    evidence: [],
    recent: null,
    delta: null,
    recommendations: recommendationsFor.pawns,
  })

  return [tactics, openings2, strategy, attack, defense, endgames2, conversion, calculation, time, kingSafety, pawns]
}

/** Сводка по всем навыкам для центра обучения и тренера. */
export function skillsSummary(skills: SkillProfile[]) {
  const rated = skills.filter(skill => skill.score != null)
  const averageScore = rated.length ? average(rated.map(skill => skill.score!)) : null
  const weakest = [...rated].sort((a, b) => a.score! - b.score!).slice(0, 3)
  const strongest = [...rated].sort((a, b) => b.score! - a.score!).slice(0, 3)
  return { rated, averageScore, weakest, strongest, missing: skills.filter(skill => skill.score == null) }
}

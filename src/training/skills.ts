import type { MoveReview } from '../core/types'
import { isPersonalGame, personalReviews } from './errors'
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
  const moves = personalReviews(games, reviews).flatMap(row => row.moves)
  const finished = games.filter(game => isPersonalGame(game) && game.outcome && !game.technicalFailure &&
    game.outcome.reason !== 'Партия прервана' && !game.intervened &&
    !game.plies.some(ply => ply.source === 'override' || ply.source === 'expedited'))

  const phaseMoves = (phase: MoveReview['phase']) => moves.filter(move => move.phase === phase)
  const tactical = (move: MoveReview) => move.missedMate || move.materialRisk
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
  const openingAttempts = openings.reduce((sum, row) => sum + row.successes + row.failures, 0)
  const openingSolved = openings.reduce((sum, row) => sum + row.successes, 0)
  const openingSuccess = openingAttempts ? openingSolved / openingAttempts * 100 : undefined
  const openings2 = make('openings', {
    score: openingAccuracy != null || openingSuccess != null
      ? average([openingAccuracy, openingSuccess].filter((x): x is number => x != null))!
      : null,
    confidence: confidence(openingMoves.length + openingAttempts, 0.85, 20),
    sampleSize: openingMoves.length + openingAttempts,
    evidence: [
      openingMoves.length ? `Ходов в дебюте: ${openingMoves.length}, точность ${openingAccuracy!.toFixed(1)}%` : '',
      openingAttempts ? 'Дебютные тренировки: ' + openingSolved + ' из ' + openingAttempts + ' успешно' : '',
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
  const defenceList = moves.filter(move => move.bestScore != null && move.bestScore <= -120)
  const defenceAccuracy = accuracyOf(defenceList)
  const defense = make('defense', {
    score: defenceAccuracy ?? null,
    confidence: confidence(defenceList.length, 0.4, 40),
    sampleSize: defenceList.length,
    evidence: defenceList.length
      ? [`Ходов в позициях с отставанием по оценке: ${defenceList.length}, точность ${defenceAccuracy!.toFixed(1)}%`]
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
  const conversionMoves = endMoves.filter(move => move.bestScore != null && move.bestScore >= 180)
  const conversion = make('conversion', {
    score: accuracyOf(conversionMoves) ?? null,
    confidence: confidence(conversionMoves.length, 0.5, 30),
    sampleSize: conversionMoves.length,
    evidence: conversionMoves.length ? ['Ходов в эндшпиле с перевесом по оценке: ' + conversionMoves.length] : [],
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
  const timed = finished.filter(game => game.config.minutes > 0 && game.plies.length > 0)
  const timeLosses = timed.filter(game => /время/i.test(game.outcome?.reason ?? '') && game.outcome?.winner !== game.config.player).length
  const time = make('time', {
    score: timed.length ? (1 - timeLosses / timed.length) * 100 : null,
    confidence: confidence(timed.length, 0.45, 20),
    sampleSize: timed.length,
    evidence: timed.length ? ['Партий с часами: ' + timed.length + ', поражений по времени: ' + timeLosses] : [],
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

  const practiceBySkill = new Map<SkillId, { solved: number; count: number }>()
  for (const exercise of input.exercises ?? []) {
    const attempt = exercise.attempts.at(-1)
    if (!attempt) continue
    const row = practiceBySkill.get(exercise.skill) ?? { solved: 0, count: 0 }
    row.count++
    if (attempt.success) row.solved++
    practiceBySkill.set(exercise.skill, row)
  }
  return [tactics, openings2, strategy, attack, defense, endgames2, conversion, calculation, time, kingSafety, pawns]
    .map(profile => {
      const practice = practiceBySkill.get(profile.id)
      if (!practice) return profile
      const sampleSize = profile.sampleSize + practice.count
      const certainty = Math.max(profile.confidence, confidence(practice.count, 0.55, 20))
      return { ...profile, sampleSize, confidence: certainty, level: level(certainty),
        score: ((profile.score ?? 0) * profile.sampleSize + practice.solved * 100) / sampleSize,
        evidence: [...profile.evidence, 'Упражнений из партий решено: ' + practice.solved + ' из ' + practice.count] }
    })
}

/** Сводка по всем навыкам для центра обучения и тренера. */
export function skillsSummary(skills: SkillProfile[]) {
  const rated = skills.filter(skill => skill.score != null)
  const comparable = rated.filter(skill => skill.level === 'medium' || skill.level === 'high')
  const averageScore = comparable.length ? average(comparable.map(skill => skill.score!)) : null
  const weakest = [...comparable].sort((a, b) => a.score! - b.score!).slice(0, 3)
  const strongest = [...comparable].sort((a, b) => b.score! - a.score!).slice(0, 3)
  return { rated, averageScore, weakest, strongest, missing: skills.filter(skill => skill.score == null) }
}

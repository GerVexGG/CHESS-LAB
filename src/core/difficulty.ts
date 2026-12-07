import type { EngineEntry, GameConfig } from './types'

export const difficultyLabels = ['Новичок','Начинающий','Любитель','Опытный','Продвинутый','Эксперт','Максимальная сила'] as const
export const eloBands = [
  { name: 'Новичок', min: 200, max: 600, default: 400 },
  { name: 'Начинающий', min: 600, max: 1000, default: 800 },
  { name: 'Любитель', min: 1000, max: 1400, default: 1200 },
  { name: 'Опытный', min: 1400, max: 1800, default: 1600 },
  { name: 'Продвинутый', min: 1800, max: 2200, default: 2000 },
  { name: 'Эксперт', min: 2200, max: 2600, default: 2400 },
  { name: 'Мастер', min: 2600, default: 2800 },
] as const
export const targetEloMin = 200
export const targetEloMax = 4000
export const targetEloBand = (elo: number) => eloBands.findLastIndex(band => elo >= band.min)
export const eloBandLabel = (band: (typeof eloBands)[number]) => band.name + ' · ' +
  ('max' in band ? band.min + '–' + band.max : band.min + '+')

type TargetSettings = {
  elo?: number; skill?: number; depth?: number; time?: number; strict: boolean; method: string; range: string; applied: string; note: string;
}
export function targetStrength(entry: EngineEntry | undefined, target: number, maximum = false,
  budget?: Pick<GameConfig, 'depth' | 'think'>): TargetSettings {
  const options = entry?.diagnostic?.identity?.options ?? []
  const option = (name: string) => options.find(item => item.name.toLowerCase() === name)
  const stockfish = entry?.id === 'stockfish' && !entry.exe
  const elo = option('uci_elo')
  const skill = option('skill level')
  const min = elo?.min ?? (stockfish ? 1320 : undefined)
  const max = elo?.max ?? (stockfish ? 3190 : undefined)
  const nativeElo = (stockfish || Boolean(option('uci_limitstrength'))) && min != null && max != null
  const skillMin = skill?.min ?? (stockfish ? 0 : undefined)
  const skillMax = skill?.max ?? (stockfish ? 20 : undefined)
  const fallback = nativeElo ? 'UCI Elo ' + min + '–' + max : skillMin != null && skillMax != null ?
    'Skill Level ' + skillMin + '–' + skillMax : 'Шкала Elo не заявлена'
  const range = entry?.adapter === 'maia' ? 'Сети Maia 1100–1900 с шагом 200' :
    entry?.adapter === 'maia3' ? 'Вход SelfElo модели Maia-3' : fallback
  if (maximum) return { method: 'Полная сила движка', strict: true, range,
    applied: entry?.adapter === 'maia' ? 'Сеть Maia 1900' : entry?.adapter === 'maia3' ? 'SelfElo 2500, температура 0' :
      skillMax == null ? 'Поиск с заданным бюджетом' : 'Skill Level ' + skillMax, note: 'Без искусственного ослабления.' }
  if (entry?.adapter === 'maia') {
    const model = Math.min(1900, Math.max(1100, 1100 + Math.round((target - 1100) / 200) * 200))
    return { elo: model, method: 'Выбор сети Maia', range, applied: 'Maia ' + model, strict: model === target,
      note: model === target ? 'Это уровень обученной модели.' : 'Установлена ближайшая доступная сеть.' }
  }
  if (entry?.adapter === 'maia3') {
    const input = Math.min(5000, Math.max(0, target))
    return { elo: input, method: 'Настройка входного уровня модели', range, applied: 'SelfElo ' + input, strict: false,
      note: 'Вход модели задаёт предпочтения ходов. Соответствие человеческому Elo не измерено.' }
  }
  if (nativeElo && (target >= min || skillMin == null || skillMax == null)) {
    const value = Math.min(max, Math.max(min, target))
    return { elo: value, method: 'Нативный UCI Elo', range, applied: 'UCI Elo ' + value, strict: value === target,
      note: value === target ? 'Значение на шкале движка. Сила в этом контроле может отличаться.' : 'Запрос за пределами шкалы движка.' }
  }
  const band = Math.max(0, targetEloBand(target))
  const depth = Math.min(budget?.depth ?? Infinity, [1, 2, 4, 7, 10, 14, 19][band])
  const time = Math.min(budget?.think ?? Infinity, [45, 75, 140, 260, 480, 850, 1500][band])
  if (skillMin != null && skillMax != null) {
    const value = skillMin + Math.round((skillMax - skillMin) * Math.max(0, Math.min(.95,
      (target - (nativeElo ? min - 600 : targetEloMin)) / (nativeElo ? 2800 : 3200))))
    return { skill: value, depth, time, method: 'Навык и бюджет поиска', range: range + ' · Skill Level ' + skillMin + '–' + skillMax,
      applied: 'Skill Level ' + value + ' · до глубины ' + depth + ' / ' + time + ' мс', strict: false,
      note: 'Приблизительная настройка. Рейтинг для этого бюджета нужно измерить в матчах.' }
  }
  return { depth, time, method: 'Ограничение бюджета поиска', range, applied: 'До глубины ' + depth + ' / ' + time + ' мс',
    strict: false, note: 'Приблизительная настройка. Движок может играть значительно сильнее цели.' }
}
const targets = [900, 1150, 1450, 1700, 1950, 2250]
export function strengthSettings(entry: EngineEntry | undefined, index: number) {
  const level = Math.min(6, Math.max(0, Math.round(index)))
  const options = entry?.diagnostic?.identity?.options ?? []
  const names = new Set([...options.map(option => option.name), ...entry?.protocolOptions ?? []].map(name => name.toLowerCase()))
  const eloOption = options.find(option => /^UCI_Elo$/i.test(option.name))
  const skillOption = options.find(option => /^Skill Level$/i.test(option.name))
  const target = targets[level] ?? 2500
  if (level === 6) return { method: 'Максимум выбранного движка', max: true, elo: target, reachable: true }
  if (entry?.adapter === 'maia') return { method: 'Сети Maia · 1100–1900', max: false,
    elo: Math.min(1900, Math.max(1100, 1100 + 200 * Math.round((target - 1100) / 200))), reachable: target >= 1100 && target <= 1900 }
  if (entry?.adapter === 'maia3') return { method: 'Входной уровень модели Maia-3', max: false, elo: target, reachable: true }
  const typed = entry?.id === 'stockfish' || names.has('uci_elo') && names.has('uci_limitstrength')
  const min = eloOption?.min ?? (entry?.id === 'stockfish' ? 1320 : undefined)
  const max = eloOption?.max ?? (entry?.id === 'stockfish' ? 3190 : undefined)
  if (typed && min != null && max != null && target >= min && target <= max) {
    return { method: 'Нативный UCI Elo · ' + min + '–' + max, elo: target, max: false, reachable: true }
  }
  if (entry?.id === 'stockfish' || names.has('skill level')) {
    return { method: 'Уровень навыка движка', max: false, elo: target,
      skill: (skillOption?.min ?? 0) + Math.round(((skillOption?.max ?? 20) - (skillOption?.min ?? 0)) * level / 6), reachable: true }
  }
  return { method: 'Бюджет глубины и времени · сила приблизительна', max: false, elo: target,
    depth: [2,4,7,10,14,19][level], time: [75,130,220,400,800,1500][level], reachable: false }
}

export const ultimatePresets = {
  fast: { name: 'Ultimate Fast', threads: 2, hash: 64, depth: 17, think: 320 },
  balanced: { name: 'Ultimate Balanced', threads: 4, hash: 128, depth: 23, think: 1000 },
  deep: { name: 'Ultimate Deep', threads: 8, hash: 512, depth: 32, think: 4200 },
  unlimited: { name: 'Ultimate Unlimited', threads: 8, hash: 512, depth: 128, think: 300000 },
}
export function ultimateLimits(level: keyof typeof ultimatePresets, limits: { threads: number; memory: number }, minutes: number) {
  const preset = ultimatePresets[level]
  const time = level === 'unlimited' ? minutes ? 'по часам партии, до 5 минут на поиск' : 'до ручной остановки' : 'до ' + preset.think + ' мс на поиск'
  return Math.min(preset.threads, limits.threads) + ' поток(а/ов) · Hash ' + Math.min(preset.hash, limits.memory) + ' МиБ · ' +
    (level === 'unlimited' && !minutes ? time : 'глубина до ' + preset.depth + ' · ' + time)
}
export function ultimateConfig(config: GameConfig, level: keyof typeof ultimatePresets): GameConfig {
  const { threads, hash, depth, think } = ultimatePresets[level]
  return { ...config, engine: 'stockfish', engineName: 'Stockfish 19', profile: 'Победитель', max: true, difficulty: 6, ultimate: level,
    policy: 'strong', timePolicy: level === 'unlimited' ? 'clock' : 'fixed', threads, hash, depth, think, diversity: 0, repertoire: 'any',
    bookGuard: 0, openingId: undefined, startWithOpening: false, personality: undefined, opponent: undefined, nativeOptions: {},
    nodeLimit: undefined, pace: { mode: 'instant' } }
}

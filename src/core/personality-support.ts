import type { EngineEntry } from './types'
import { personality, rodentPersonalities, type PersonalityWeights } from './personalities'
import baseline from './personality-baseline.json'

type Proof = { samples: number; applied: number; changed: number; games: number; methods: Record<string, number> }
const evidence = baseline as Record<string, { fingerprint: string; profiles: Record<string, Proof> }>

export const supportLabels = {
  native: 'Нативная поддержка',
  external: 'Полная внешняя поддержка',
  partial: 'Частичная поддержка',
  unsupported: 'Не поддерживается',
  unchecked: 'Требует проверки',
}

export function personalitySupport(entry: EngineEntry | undefined, profile: string, weights?: PersonalityWeights, helper = true) {
  const definition = personality(profile, weights)
  if (!entry || entry.disabled || !definition) return { status: 'unsupported' as const, detail: 'Характер недоступен.' }
  const options = entry.diagnostic?.identity?.options.map(item => item.name) ?? entry.protocolOptions ?? []
  const native = !weights && entry.id === 'rodent' && profile in rodentPersonalities && options.some(option => /^PersonalityFile$/i.test(option))
  const multiPv = options.some(option => /^MultiPV$/i.test(option)) || entry.id === 'stockfish' && !entry.exe
  const human = entry.adapter === 'maia3' || entry.adapter === 'maia' || (definition.weights.human ?? 0) >= 55
  const mechanism = native ? 'Нативный файл и сравнение кандидатов.' : human ? 'Ранги Maia и оценка кандидатов.' :
    multiPv ? 'Внешний выбор кандидатов MultiPV.' : 'Кандидаты вспомогательного Stockfish.'
  if (!native && !multiPv && !helper) return { status: 'unsupported' as const, detail: 'Движок не даёт кандидатов и вспомогательный поиск недоступен.' }
  const record = evidence[entry.id]
  const row = weights ? undefined : record?.profiles[profile]
  if (!row || entry.diagnostic?.invalidated || record.fingerprint !== (entry.verificationFingerprint ?? entry.diagnostic?.fingerprint)) {
    return { status: 'unchecked' as const, detail: mechanism }
  }
  const rate = row.applied + '/' + row.samples + ' решений с политикой'
  const detail = mechanism + ' ' + rate + ' · ход изменился ' + row.changed + ' · партий ' + row.games + '.'
  if (native && row.methods.native) return { status: 'native' as const, detail }
  if (multiPv && !human && row.samples >= 4 && row.applied === row.samples && row.changed > 0) return { status: 'external' as const, detail }
  return { status: 'partial' as const, detail }
}

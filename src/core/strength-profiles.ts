import { makeOpponent } from './opponents'
import type { EngineEntry } from './types'
import { targetStrength } from './difficulty'

export type ValidationSetup = { engine: string; target: number; character: string }
export const referenceDefinitions = [
  { id: 'rodent-800', engine: 'rodent', target: 800 },
  { id: 'sf-1320', engine: 'stockfish', target: 1320 },
  { id: 'sf-1600', engine: 'stockfish', target: 1600 },
  { id: 'sf-2000', engine: 'stockfish', target: 2000 },
  { id: 'sf-2400', engine: 'stockfish', target: 2400 },
]

export function validationProfile(entry: EngineEntry, config: ValidationSetup, id?: string) {
  return makeOpponent(entry.name + ' · ' + config.target + (config.character ? ' · ' + config.character : ''),
    'custom', { engine: entry.id, targetElo: config.target, elo: config.target, profile: config.character || 'Базовая политика',
      repertoire: 'any', policy: 'balanced', diversity: 0 }, id)
}

export function referenceProfiles(entries: EngineEntry[]) {
  return referenceDefinitions.flatMap(ref => {
    const entry = entries.find(row => row.id === ref.engine && !row.diagnostic?.invalidated && !row.diagnostic?.error)
    if (!entry || !targetStrength(entry, ref.target).strict) return []
    return [validationProfile(entry, { ...ref, character: '' }, ref.id)]
  })
}

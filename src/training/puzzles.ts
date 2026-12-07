import type { PuzzleSet } from './types'

// ---------------------------------------------------------------------------
// Пользовательские подборки задач и избранное. Хранятся в коллекции
// `puzzleSets` как отдельные записи. Системная подборка «Избранное» имеет
// фиксированный id. Функции возвращают одну запись для `put` либо `null`,
// когда запись нужно удалить.
// ---------------------------------------------------------------------------

export const FAVORITES_ID = '__favorites__'

export function favoriteSet(sets: PuzzleSet[]): PuzzleSet | undefined {
  return sets.find(set => set.favorite)
}

export function favoriteIds(sets: PuzzleSet[]): Set<string> {
  return new Set(favoriteSet(sets)?.puzzleIds ?? [])
}

/** Переключает избранное задачи. Возвращает запись для записи или null для удаления. */
export function toggleFavorite(sets: PuzzleSet[], puzzleId: string): PuzzleSet | null {
  const existing = favoriteSet(sets)
  const ids = new Set(existing?.puzzleIds ?? [])
  if (ids.has(puzzleId)) ids.delete(puzzleId)
  else ids.add(puzzleId)
  if (ids.size === 0) return null
  return { id: FAVORITES_ID, name: 'Избранное', puzzleIds: [...ids], favorite: true, created: existing?.created ?? Date.now() }
}

/** Новая пользовательская подборка. */
export function newCollection(name: string): PuzzleSet {
  return { id: crypto.randomUUID(), name: name.trim().slice(0, 60), puzzleIds: [], created: Date.now() }
}

export function renameCollection(set: PuzzleSet, name: string): PuzzleSet {
  return { ...set, name: name.trim().slice(0, 60) }
}

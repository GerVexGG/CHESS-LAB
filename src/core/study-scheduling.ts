import { stopEngine, type Channel } from './engine'
import { useLab } from './store'
import { engineOwnsTurn } from './workbench'

export function foregroundSearch() {
  const state = useLab.getState()
  const game = state.route === 'game' && state.games.find(row => row.id === state.active)
  return Boolean(game && !game.paused && !game.outcome && !game.technicalFailure && game.viewPly == null && engineOwnsTurn(game))
}

export async function studySearch<T>(channel: Channel, active: () => boolean, search: (valid: () => boolean) => Promise<T>) {
  while (active()) {
    if (foregroundSearch()) {
      await new Promise(resolve => setTimeout(resolve, 80))
      continue
    }
    let displaced = false
    const unsubscribe = useLab.subscribe(() => {
      if (!displaced && foregroundSearch()) {
        displaced = true
        stopEngine(channel)
      }
    })
    try {
      const result = await search(() => active() && !displaced)
      if (!displaced && active()) return result
    } catch (error) {
      if (!displaced) throw error
    } finally {
      unsubscribe()
    }
  }
  throw Error('cancelled')
}

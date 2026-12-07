import type { Tournament, TournamentRound } from './opponent-types'

export function roundStatus(round: TournamentRound) {
  if (round.error || round.game?.outcome?.reason === 'Партия прервана') return 'failure'
  if (!round.game?.outcome) return round.game?.plies.length ? 'unfinished' : 'pending'
  return round.game.outcome.reason.includes('лимиту полуходов') ? 'limit' : 'natural'
}

export function matchStrength(tournament: Tournament, participant: string, reference: string) {
  const rounds = tournament.rounds.filter(round =>
    (round.white === participant && round.black === reference) || (round.white === reference && round.black === participant))
  const counts = { natural: 0, limit: 0, failure: 0, unfinished: 0, pending: 0 }
  const groups = new Map<string, TournamentRound[]>()
  for (const [index, round] of tournament.rounds.entries()) {
    if (!rounds.includes(round)) continue
    counts[roundStatus(round)]++
    const key = round.pair ?? String(Math.floor(index / 2))
    const group = groups.get(key) ?? []
    group.push(round)
    groups.set(key, group)
  }
  const clustered = new Map<string, number[]>()
  let paired = 0
  const points = (round: TournamentRound) => {
    const winner = round.game?.outcome?.winner
    return winner ? Number((winner === 'w' ? round.white : round.black) === participant) : .5
  }
  for (const [first, second, extra] of groups.values()) {
    if (!second || extra || first.fen !== second.fen || first.white !== second.black || first.black !== second.white ||
        roundStatus(first) !== 'natural' || roundStatus(second) !== 'natural') continue
    const key = first.fen.split(' ').slice(0, 4).join(' ')
    const scores = clustered.get(key) ?? []
    scores.push((points(first) + points(second)) / 2)
    clustered.set(key, scores)
    paired++
  }
  const means = [...clustered.values()].map(scores => scores.reduce((sum, score) => sum + score, 0) / scores.length)
  const n = means.length
  const proportion = n ? means.reduce((sum, score) => sum + score, 0) / n : undefined
  // Each starting position has the same weight, regardless of how often it is repeated.
  const margin = n ? Math.sqrt(Math.log(40) / (2 * n)) : 1
  const interval = proportion == null ? undefined :
    [Math.max(0, proportion - margin), Math.min(1, proportion + margin)] as const
  const delta = (p: number) => 400 * Math.log10(p / (1 - p))
  const eloInterval = interval && [delta(interval[0]), delta(interval[1])] as readonly [number, number] | undefined
  const resolved = Boolean(eloInterval && eloInterval[1] - eloInterval[0] <= 300 &&
    (counts.natural === paired * 2) && !counts.limit && !counts.failure && !counts.unfinished && !counts.pending)
  return { participant, reference, counts, paired, starts: n, proportion, interval, eloInterval,
    index: resolved && proportion != null ? Math.round(delta(proportion)) : undefined }
}

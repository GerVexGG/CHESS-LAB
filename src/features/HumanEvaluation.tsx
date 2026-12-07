import { useEffect, useRef, useState } from 'react'
import { Chess } from 'chess.js'
import { replay, variation } from '../core/chess'
import { displayScore, engineSearch, stopEngine } from '../core/engine'
import { humanFinding, humanPolicy, objectiveLoss } from '../core/human-moves'
import { moveTraits, stylePreference } from '../core/opponents'
import { moveReasons } from '../core/position-report'
import { getEngineEntries, useLab } from '../core/store'
import type { PolicyMove } from '../core/opponent-types'
import type { EngineLine, Game } from '../core/types'
import { Field, NumberField } from '../ui/common'

export function HumanEvaluation({ start, moves, played, game, add }: {
  start: string; moves: string[]; played?: string; game?: Game; add: (moves: string[]) => void
}) {
  const modern = getEngineEntries().some(row => row.id === 'maia3' && row.exe && !row.disabled)
  const [model, setModel] = useState(modern ? 'maia3' : 'maia')
  const [elo, setElo] = useState(game?.config.elo ?? 1500)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ line: EngineLine; policy?: PolicyMove; loss: number }[]>()
  const [problem, setProblem] = useState('')
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => { if (controller.current) { controller.current.abort(); stopEngine('human-analysis') } }, [])
  async function run() {
    const abort = new AbortController()
    controller.current = abort; setBusy(true); setProblem(''); setResult(undefined)
    try {
      const board = replay(start, moves)
      const basis = { fen: start, moves, depth: 14, timeMs: 330, threads: 1, hash: 32 }
      const scores = await engineSearch('human-analysis', { ...basis, multiPv: 3 })
      if (!scores.lines.length) throw Error('Нет вариантов для этой позиции.')
      if (abort.signal.aborted) return
      let policy: PolicyMove[] = []
      try { policy = await humanPolicy('human-analysis', board, { ...basis, elo }, model, () => !abort.signal.aborted) }
      catch (error) { if (!abort.signal.aborted) setProblem('Maia недоступна: ' + String(error)) }
      const options = [...scores.lines]
      for (const move of new Set([played, ...policy.slice(0, 2).map(row => row.uci)])) {
        if (abort.signal.aborted) return
        if (!move || options.some(row => row.pv[0] === move) || !board.moves({ verbose: true }).some(row => row.lan === move)) continue
        const line = (await engineSearch('human-analysis', { ...basis, multiPv: 1, roots: [move] })).lines[0]
        if (line?.pv[0] === move) options.push(line)
      }
      if (!abort.signal.aborted) setResult(options.map(line => ({
        line, policy: policy.find(row => row.uci === line.pv[0]), loss: objectiveLoss(scores.lines[0], line),
      })))
    } catch (error) { if (!abort.signal.aborted) setProblem(String(error)) }
    finally { if (controller.current === abort) { controller.current = null; if (!abort.signal.aborted) setBusy(false) } }
  }
  const board = replay(start, moves)
  return <div className="stack">
    <div className="form-grid">
      <Field label="Модель находимости"><select value={model} disabled={busy} onChange={event => { setModel(event.target.value); setResult(undefined) }}>
        <option value="maia">Maia · первый ход модели</option>{modern && <option value="maia3">Maia-3 · 5M</option>}</select></Field>
      <NumberField label="Входной уровень модели" value={elo} min={model === 'maia' ? 1100 : 800} max={model === 'maia' ? 1900 : 3500}
        onChange={value => { setElo(value); setResult(undefined) }} />
    </div>
    <div className="row wrap"><button className="secondary" disabled={busy || board.isGameOver()} onClick={() => void run()}>Двойная оценка</button>
      {busy && <button className="text-button" onClick={() => { controller.current?.abort(); stopEngine('human-analysis'); setBusy(false) }}>Остановить двойную оценку</button>}</div>
    {busy && <small role="status">Считаем Stockfish и читаем политику Maia…</small>}
    {problem && <p className="muted small">{problem}</p>}
    {result?.map(({ line, loss, policy }) => {
      const verdict = humanFinding(loss, policy?.rank)
      const traits = moveTraits(board, line.pv[0])
      const fit = game?.config.style && traits && !(game.config.opponent?.concealed && !game.outcome && !game.opponentRevealed) ?
        Math.round(stylePreference(game.config.style, traits)) : undefined
      return <div className="human-evaluation" key={line.pv[0]}>
        <button className="text-button" onClick={() => add(line.pv.slice(0, 8))}>
          {variation(board.fen(), line.pv.slice(0, 3)).join(' ')} · Stockfish {displayScore(line)} · потеря {loss} сп.</button>
        <small>{verdict.label} · {policy ? 'Maia №' + policy.rank : verdict.natural}{policy?.probability == null ? '' :
          ' · ' + (policy.probability * 100).toFixed(1) + '% по модели'}{fit == null ? '' : ' · характер ' + fit}</small>
        <small className="muted">{moveReasons(board, line.pv[0])?.lines.join(' ')}</small>
      </div>
    })}
    {!!result?.length && <small className="muted">Оценка за сторону хода. Политика Maia зависит от заданного уровня и контекста модели.</small>}
  </div>
}

export function PracticeProgress({ game }: { game: Game }) {
  const practice = game.training
  const [status, setStatus] = useState('')
  useEffect(() => {
    if (!practice || practice.kind === 'odds') return
    const ply = game.plies.length
    if (!ply || !game.outcome && ply % 4 !== 0 || practice.samples?.some(row => row.ply === ply)) return
    const moves = game.plies.map(row => row.uci)
    let cancelled = false
    const add = (cp: number) => {
      const state = useLab.getState()
      const current = state.games.find(row => row.id === game.id)
      if (cancelled || !current?.training || current.plies.length !== ply || current.plies.some((row, i) => row.uci !== moves[i])) return
      const training = current.training
      if (training.samples?.some(row => row.ply === ply)) return
      state.updateGame({ ...current, training: { ...training, samples: [...training.samples ?? [], { ply, cp }],
        bestCp: Math.max(cp, training.bestCp ?? cp), bestAt: cp > (training.bestCp ?? -Infinity) ? ply : training.bestAt } })
    }
    const board = replay(game.fen, moves)
    if (board.isGameOver()) {
      if (!board.isCheckmate()) add(0)
      return
    }
    void engineSearch('practice', { fen: game.fen, moves, depth: 12, timeMs: 200, multiPv: 1, threads: 1, hash: 24 })
      .then(result => {
        const line = result.lines[0]
        if (line) add((line.centipawns ?? Math.sign(line.mate ?? 0) * 1000) * (board.turn() === game.config.player ? 1 : -1))
      }).catch(error => { if (!cancelled && !String(error).includes('cancelled')) setStatus('Оценка позиции недоступна.') })
    return () => { cancelled = true; stopEngine('practice') }
  }, [game.id, game.plies, game.outcome, game.fen, game.config.player, practice])
  if (!practice) return null
  if (practice.kind === 'odds') return <small className="tag">Тренировка с форой</small>
  const top = [...game.plies].map((ply, index) => ({ ply, index })).filter(row => row.ply.decision?.source === 'human' && (row.ply.decision.loss ?? 0) >= 35)
    .sort((a, b) => (b.ply.decision!.loss ?? 0) - (a.ply.decision!.loss ?? 0)).slice(0, 3)
  const result = game.outcome ? game.outcome.winner === game.config.player ? 'Победа игрока' :
    game.outcome.winner ? 'Поражение' : 'Ничья' : 'Партия продолжается'
  return <details className="subsection">
    <summary>{practice.kind === 'swindle' ? 'Спасение позиции' : 'Реализация преимущества'} · {result}</summary>
    <p className="small">Сопротивление · {game.plies.length} полуходов. Старт {practice.startCp ?? '—'} сп., лучшая оценка {practice.bestCp ?? '—'} сп.
      {' '}Замеров {practice.samples?.length ?? 0}.</p>
    {!!top.length && <p className="small">Самые дорогие решения модели · {top.map(row => (row.index + 1) + ' полуход, ' +
      row.ply.decision!.loss + ' сп.').join(' · ')}</p>}
    {status && <p className="muted small">{status}</p>}
  </details>
}

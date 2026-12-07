import { useEffect, useMemo, useState } from 'react'
import { Activity, ArrowRight, GitCompare, Play } from 'lucide-react'
import { replay, values } from '../core/chess'
import { displayScore, engineSearch, stopEngine } from '../core/engine'
import { useLab } from '../core/store'
import type { EngineResult, Game } from '../core/types'
import { Board, BoardNav, Empty, Field, PageHeader, Toggle, useFlip } from '../ui/common'
import { CoachButton, gameContext } from './AiCoach'

const label = (game: Game) => game.title || game.headers?.Event || (game.config.engine === 'maia' ? 'Maia' : 'Stockfish') + ' · ' + new Date(game.created).toLocaleString('ru')
const outcome = (game: Game) => !game.outcome ? 'Партия идёт' : (game.outcome.winner === 'w' ? '1–0' : game.outcome.winner === 'b' ? '0–1' : '½–½') + ' · ' + game.outcome.reason

export function ComparePage({ playFrom }: { playFrom: (fen: string) => void }) {
  const games = useLab(state => state.games)
  const pair = useLab(state => state.comparison)
  const [left, setLeft] = useState(pair?.[0] ?? games.at(0)?.id ?? '')
  const [right, setRight] = useState(pair?.[1] ?? games.at(1)?.id ?? '')
  const [indexes, setIndexes] = useState<[number, number]>([0, 0])
  const [linked, setLinked] = useState(true)
  const [evaluate, setEvaluate] = useState(true)
  const l = games.find(game => game.id === left)
  const r = games.find(game => game.id === right)
  function choose(index: 0 | 1, id: string) {
    if (index === 0) setLeft(id); else setRight(id)
    setIndexes(current => linked ? [0, 0] : index === 0 ? [0, current[1]] : [current[0], 0])
  }
  function navigate(index: 0 | 1, at: number) {
    setIndexes(current => linked ? [at, at] : index === 0 ? [at, current[1]] : [current[0], at])
  }
  return <><PageHeader title="Сравнение партий" subtitle="Две позиции, независимая оценка Stockfish и общий ход при синхронизации">
    <Toggle label="Синхронные ходы" value={linked} onChange={value => { setLinked(value); if (value) setIndexes([indexes[0], indexes[0]]) }} />
    <Toggle label="Оценка" value={evaluate} onChange={setEvaluate} />
    {l && r && <CoachButton context={{ ...gameContext(l, indexes[0]), scope: 'compare:' + l.id + ':' + r.id, label: 'Сравнение партий',
      other: { label: 'Правая доска', start: r.fen, moves: r.plies.slice(0, indexes[1]).map(row => row.uci) } }} text="Объяснить различия" />}
  </PageHeader>
    {games.length < 2 && <Empty>Сыграйте вторую партию, импортируйте PGN или создайте ветку в игровом окне.</Empty>}
    <div className="compare-layout">{([l, r] as const).map((game, i) => {
      const side = i as 0 | 1
      return <section className="panel stack compare-side" key={side}>
        <Field label={side === 0 ? 'Левая партия' : 'Правая партия'}><select value={side === 0 ? left : right} onChange={event => choose(side, event.target.value)}>
          <option value="">Выберите запись</option>{games.map(row => <option value={row.id} key={row.id}>{label(row)}</option>)}</select></Field>
        {game ? <CompareBoard key={game.id} side={side} game={game} cursor={indexes[side]} navigate={at => navigate(side, at)}
          evaluate={evaluate} playFrom={playFrom} /> : <Empty>Выберите партию.</Empty>}
      </section>
    })}</div>
  </>
}

function CompareBoard({ side, game, cursor, navigate, evaluate, playFrom }: {
  side: 0 | 1; game: Game; cursor: number; navigate: (at: number) => void; evaluate: boolean; playFrom: (fen: string) => void
}) {
  const [flip, turn] = useFlip()
  const available = useLab(state => state.engines[0])
  const [result, setResult] = useState<EngineResult>()
  const [problem, setProblem] = useState('')
  const at = Math.min(game.plies.length, cursor)
  const moves = useMemo(() => game.plies.slice(0, at).map(row => row.uci), [game.plies, at])
  const board = useMemo(() => replay(game.fen, moves), [game.fen, moves])
  const channel = side === 0 ? 'compare-left' : 'compare-right'
  const fen = board.fen()
  useEffect(() => {
    setResult(undefined); setProblem('')
    if (!evaluate || !available || !board.moves().length) return
    let valid = true
    const timer = setTimeout(() => void engineSearch(channel, { fen: game.fen, moves, timeMs: 300, depth: 13, multiPv: 1, threads: 1, hash: 16 })
      .then(data => { if (valid) setResult(data) }).catch(error => { if (valid) setProblem(String(error)) }), 140)
    return () => { valid = false; clearTimeout(timer); stopEngine(channel) }
  }, [channel, evaluate, available, game.fen, moves])
  const material = board.board().flat().reduce((total, piece) => total + (piece ? values[piece.type] * (piece.color === 'w' ? 1 : -1) : 0), 0)
  const row = result?.lines[0]
  return <>
    <div className="compare-caption row between"><small className="muted">{outcome(game)}</small><span className="tag mono">{displayScore(row, board.turn() === 'w' ? 1 : -1)}</span></div>
    <Board fen={fen} flip={flip} last={moves.at(-1)} />
    <BoardNav current={at} last={game.plies.length} navigate={navigate} flip={turn} />
    <small className="muted">Материал: {material === 0 ? 'равен' : (material > 0 ? 'белые +' : 'чёрные +') + Math.abs(material)}
      {row ? ' · глубина ' + row.depth : ''}</small>
    {problem && <p className="error small">{problem}</p>}
    <div className="row wrap"><button className="text-button" onClick={() => useLab.getState().addAnalysis({
      fen: game.fen, moves: game.plies.map(ply => ply.uci), gameId: game.id, at,
    }, label(game))}><Activity size={15} /> Анализ</button><button className="text-button" onClick={() => playFrom(fen)}><Play size={15} /> Позиция <ArrowRight size={13} /></button></div>
  </>
}

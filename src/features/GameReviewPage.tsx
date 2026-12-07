import { useMemo, useRef, useState } from 'react'
import { Activity, ArrowRight, BrainCircuit, ChevronRight, Crosshair, Flag, Sparkles, Square as Stop, Target, TrendingUp } from 'lucide-react'
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { replay } from '../core/chess'
import { analyse, useLab } from '../core/store'
import { forkGame } from '../core/workbench'
import { computeSkills, classifyErrors, ERROR_CATEGORIES, skillsSummary } from '../training'
import { reviewGameV2, reviewPresets, presetNames, stopReview, CATEGORY_LABELS, CATEGORY_GLYPHS, isCritical, type GameReview, type ReviewPreset, type ReviewedMove } from '../review'
import type { Game } from '../core/types'
import { Board, BoardNav, Empty, Field, PageHeader, useFlip } from '../ui/common'
import { SplitGrip } from '../ui/SplitGrip'
import { CoachButton, gameContext } from './AiCoach'

const gameName = (g: Game) => g.title || (g.imported ? [g.headers?.White, g.headers?.Black].filter(Boolean).join(' — ') || 'Импортированная партия' :
  g.mode === 'manual' ? 'Ручная партия' : g.config.engineName ?? g.config.engine)

export function GameReviewPage({ playFrom }: { playFrom: (fen: string) => void }) {
  const games = useLab(state => state.games)
  const reviewTarget = useLab(state => state.reviewTarget)
  const stockfish = useLab(state => state.engines[0])
  const [gameId, setGameId] = useState<string>(reviewTarget ?? '')
  const [preset, setPreset] = useState<ReviewPreset>('standard')
  const [budget, setBudget] = useState(reviewPresets.standard)
  const [review, setReview] = useState<GameReview>()
  const [progress, setProgress] = useState<{ done: number; total: number }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState(0)
  const [maia, setMaia] = useState(false)
  const job = useRef(0)

  const completed = useMemo(() => [...games].filter(g => g.outcome && g.plies.length >= 2).sort((a, b) => b.updated - a.updated), [games])
  const game = games.find(g => g.id === gameId)

  const effectiveBudget = preset === 'custom' ? budget : reviewPresets[preset]

  function run() {
    if (!game || busy) return
    const run = ++job.current
    setBusy(true)
    setError('')
    setReview(undefined)
    setProgress({ done: 0, total: game.plies.length })
    void reviewGameV2({
      id: game.id, fen: game.fen, moves: game.plies.map(p => p.uci), budget: effectiveBudget, preset, maia,
      stopped: () => job.current !== run, progress: (done, total) => setProgress({ done, total }),
    }).then(result => {
      if (job.current !== run) return
      if (result) { setReview(result); setSelected(0) }
    }).catch(err => { if (job.current === run) setError(String(err)) })
      .finally(() => { if (job.current === run) setBusy(false) })
  }
  function cancel() {
    job.current++
    stopReview()
    setBusy(false)
    setProgress(undefined)
  }

  if (review && game) {
    return <ReviewWorkspace game={game} review={review} selected={selected} setSelected={setSelected}
      onBack={() => setReview(undefined)} onRestart={run} playFrom={playFrom} />
  }

  return <><PageHeader title="Разбор партии" subtitle="Полный анализ с классификацией ходов, точностью и рекомендациями">
    <button className="secondary" disabled={!stockfish} onClick={() => useLab.getState().go('analysis')}>Лаборатория анализа <ArrowRight size={15} /></button>
  </PageHeader>
    <div className="dashboard-bottom">
      <section className="panel stack">
        <h2><Activity size={18} /> Настройка разбора</h2>
        <Field label="Партия"><select value={gameId} onChange={e => setGameId(e.target.value)}>
          <option value="">Выберите партию</option>
          {completed.map(g => <option key={g.id} value={g.id}>{gameName(g)} · {g.plies.length} полуходов</option>)}
        </select></Field>
        <Field label="Режим анализа"><select value={preset} onChange={e => setPreset(e.target.value as ReviewPreset)}>
          {(Object.keys(presetNames) as ReviewPreset[]).map(p => <option key={p} value={p}>{presetNames[p]}</option>)}
        </select></Field>
        {preset === 'custom' && <div className="form-grid">
          <Field label="Глубина"><input type="number" min={4} max={30} value={budget.depth} onChange={e => setBudget(b => ({ ...b, depth: Number(e.target.value) }))} /></Field>
          <Field label="Время, мс"><input type="number" min={100} max={5000} step={100} value={budget.timeMs} onChange={e => setBudget(b => ({ ...b, timeMs: Number(e.target.value) }))} /></Field>
          <Field label="MultiPV"><input type="number" min={1} max={8} value={budget.multiPv} onChange={e => setBudget(b => ({ ...b, multiPv: Number(e.target.value) }))} /></Field>
        </div>}
        <p className="muted small">Быстрый — основные ошибки, стандартный — полный разбор, глубокий и максимальный — расширенные альтернативы.</p>
        <label className="toggle"><span>Двойная оценка Maia-3</span><input type="checkbox" checked={maia} onChange={e => setMaia(e.target.checked)} /></label>
        {busy ? <button className="primary" onClick={cancel}><Stop size={16} /> Остановить · {progress?.done ?? 0}/{progress?.total ?? 0}</button>
          : <button className="primary" disabled={!game || !stockfish} onClick={run}><Activity size={16} /> Разобрать партию</button>}
        {!stockfish && <Empty>Движок Stockfish недоступен.</Empty>}
        {error && <p className="error">{error}</p>}
      </section>
      <section className="panel stack">
        <h2><Target size={18} /> О разборе</h2>
        <p className="muted small">Разбор объединяет объективную оценку Stockfish, классификацию ходов, точность по фазам, критические моменты и рекомендации Smart Coach. Классификация CHESS LAB не воспроизводит алгоритм Chess.com.</p>
        <div className="record-line"><span>Доступно завершённых партий</span><strong>{completed.length}</strong></div>
        <div className="record-line"><span>Режим по умолчанию</span><strong>{presetNames[preset]}</strong></div>
      </section>
    </div>
  </>
}

function ReviewWorkspace({ game, review, selected, setSelected, onBack, onRestart, playFrom }: {
  game: Game; review: GameReview; selected: number; setSelected: (n: number) => void; onBack: () => void; onRestart: () => void; playFrom: (fen: string) => void
}) {
  const [flip, turn] = useFlip()
  const moves = review.moves
  const move = moves[selected]
  const board = useMemo(() => replay(game.fen, game.plies.slice(0, selected).map(p => p.uci)), [game, selected])
  const { skills, errors } = useMemo(() => {
    const state = useLab.getState()
    return {
      skills: computeSkills({ games: state.games, reviews: state.reviews, attempts: state.attempts, openings: state.openings, endgames: state.endgames, exercises: state.exercises }),
      errors: classifyErrors(state.games, state.reviews),
    }
  }, [review])
  const skillSummary = skillsSummary(skills)
  const chart = moves.map(m => ({ ply: m.ply, score: m.evalAfter / 100, san: m.san, category: m.category }))
  const playerColor = game.config.player
  const categories = review.summary.categories

  return <><PageHeader title="Разбор партии" subtitle={gameName(game) + ' · ' + presetNames[review.preset] + ' · ' + review.engineName}>
    <div className="row wrap">
      <button className="secondary" onClick={onBack}>К настройкам</button>
      <button className="secondary" onClick={onRestart}>Повторить</button>
      <button className="secondary" onClick={() => useLab.getState().go('history')}>Архив <ArrowRight size={15} /></button>
    </div>
  </PageHeader>
    <div className="workspace review-workspace">
      <div className="board-column review-board">
        <div className="player-line"><span className="section-icon cyan"><Crosshair size={16} /></span>
          <div><strong>{move ? 'Полуход ' + move.ply + ' · ' + move.san : 'Разбор'}</strong>
            {move && <small>{CATEGORY_LABELS[move.category]}{move.bestSan && move.bestSan !== move.san ? ' · лучше ' + move.bestSan : ''}</small>}</div></div>
        <Board fen={board.fen()} flip={flip} last={game.plies[selected - 1]?.uci} />
        <BoardNav current={selected} last={game.plies.length} navigate={setSelected} flip={turn} />
      </div>
      <SplitGrip />
      <div className="panel stack review-inspector">
        <ReviewMoves moves={moves} selected={selected} setSelected={setSelected} playerColor={playerColor} />
        {move && <MoveBreakdown move={move} game={game} onPlay={() => playFrom(move.fen)} onAnalyse={() => analyse(move.fen, [move.move], 0, game.id)} />}
        <div className="chart review-chart"><ResponsiveContainer>
          <AreaChart data={chart} onClick={point => { if (point.activeLabel != null) setSelected(Number(point.activeLabel) - 1) }}>
            <CartesianGrid stroke="var(--line)" vertical={false} />
            <XAxis dataKey="ply" stroke="var(--muted)" />
            <YAxis stroke="var(--muted)" />
            <ReferenceLine y={0} stroke="var(--dim)" />
            <Tooltip contentStyle={{ background: 'var(--panel-bg)', borderColor: 'var(--line)' }} formatter={value => [Number(value).toFixed(2), 'Оценка']} />
            <Area dataKey="score" stroke="var(--cyan)" fill="#68d1ac1c" strokeWidth={2} />
          </AreaChart>
        </ResponsiveContainer></div>
        <ReviewAccuracy review={review} playerColor={playerColor} />
      </div>
    </div>
    <div className="dashboard-bottom review-bottom">
      <CriticalMoments review={review} setSelected={setSelected} />
      <TrainingRecommendations skills={skills} errors={errors} skillSummary={skillSummary} playFrom={playFrom} />
    </div>
  </>
}

function ReviewMoves({ moves, selected, setSelected, playerColor }: {
  moves: ReviewedMove[]; selected: number; setSelected: (n: number) => void; playerColor: 'w' | 'b'
}) {
  return <div className="review-moves">
    {moves.map((m, i) => <button key={m.ply} className={'review-move category-' + m.category + (selected === i ? ' selected' : '')} onClick={() => setSelected(i)}>
      <small>{m.ply}</small><span>{m.san}</span><span className="glyph">{CATEGORY_GLYPHS[m.category]}</span>
    </button>)}
  </div>
}

function MoveBreakdown({ move, game, onPlay, onAnalyse }: { move: ReviewedMove; game: Game; onPlay: () => void; onAnalyse: () => void }) {
  const branch = () => {
    const state = useLab.getState()
    const fork = forkGame(game, move.ply, 'Из разбора · ' + move.san, state.settings[0].guide)
    state.runGame(fork)
  }
  return <div className={'stack analysis-moment ' + (isCritical(move.category) ? 'quality-error' : move.category === 'inaccuracy' ? 'quality-miss' : 'quality-good')}>
    <div className="row between"><strong>{move.san} · {CATEGORY_LABELS[move.category]}</strong>
      <span className="tag">{move.loss} сп.</span></div>
    {move.brilliant && <div className="row wrap">{move.brilliant.map((r, i) => <span className="tag green" key={i}>{r}</span>)}</div>}
    {move.maiaRank != null && <p className="small muted">Ранг Maia-3: {move.maiaRank} · сложность {Math.round(move.complexity * 100)}%</p>}
    <p className="small">{move.note}</p>
    <CoachButton context={gameContext(game, move.ply)} prompt={isCritical(move.category) ? 'Почему этот ход плохой? Как следовало сыграть?' : 'Объясни этот ход и его последствия.'} text="Объяснить с ИИ" />
    {move.alternatives.length > 1 && <div className="subsection stack">
      <h3>Альтернативы</h3>
      {move.alternatives.slice(0, 5).map((alt, i) => <div className="record-line" key={alt.uci + i}>
        <span>{alt.san || alt.uci}{alt.uci === move.best ? ' · лучший' : ''}</span>
        <strong className="mono">{alt.score >= 0 ? '+' : ''}{(alt.score / 100).toFixed(2)} · −{alt.loss}</strong>
      </div>)}
    </div>}
    <div className="row wrap">
      <button className="text-button" onClick={onAnalyse}>Открыть в анализе</button>
      <button className="text-button" onClick={onPlay}>Играть из позиции</button>
      <button className="text-button" onClick={branch}>Создать ветку с этой позиции</button>
    </div>
  </div>
}

function ReviewAccuracy({ review, playerColor }: { review: GameReview; playerColor: 'w' | 'b' }) {
  const s = review.summary
  const acc = s.accuracy
  const fmt = (v: number | null) => v == null ? '—' : v.toFixed(1) + '%'
  return <div className="stack">
    <h2><TrendingUp size={18} /> Точность</h2>
    <div className="row between"><span>Белые</span><strong>{fmt(acc.white)}</strong></div>
    <div className="row between"><span>Чёрные</span><strong>{fmt(acc.black)}</strong></div>
    <div className="row between small"><span>Дебют</span><span className="muted">{fmt(s.accuracyByPhase.opening.white)} / {fmt(s.accuracyByPhase.opening.black)}</span></div>
    <div className="row between small"><span>Миттельшпиль</span><span className="muted">{fmt(s.accuracyByPhase.middle.white)} / {fmt(s.accuracyByPhase.middle.black)}</span></div>
    <div className="row between small"><span>Эндшпиль</span><span className="muted">{fmt(s.accuracyByPhase.end.white)} / {fmt(s.accuracyByPhase.end.black)}</span></div>
    <div className="row between small"><span>Зевков / упущений</span><span className="muted">{s.blunders.white + s.blunders.black} / {s.misses.white + s.misses.black}</span></div>
    <p className="muted small">Точность — собственная шкала CHESS LAB, не CAPS2.</p>
  </div>
}

function CriticalMoments({ review, setSelected }: { review: GameReview; setSelected: (n: number) => void }) {
  const critical = review.summary.critical
  return <section className="panel stack">
    <h2><Flag size={18} /> Критические моменты</h2>
    {critical.length ? critical.map((m, i) => <button className="record-link" key={i} onClick={() => setSelected(m.ply - 1)}>
      <span>{m.title}</span><small>{m.detail.slice(0, 80)}</small><ChevronRight size={15} /></button>)
      : <Empty>Критических моментов нет — партия сыграна ровно.</Empty>}
  </section>
}

function TrainingRecommendations({ skills, errors, skillSummary, playFrom }: {
  skills: ReturnType<typeof computeSkills>; errors: ReturnType<typeof classifyErrors>; skillSummary: ReturnType<typeof skillsSummary>; playFrom: (fen: string) => void
}) {
  const frequent = [...errors.reduce((map, e) => map.set(e.category, (map.get(e.category) ?? 0) + 1), new Map())]
    .sort((a, b) => b[1] - a[1]).slice(0, 3)
  return <section className="panel stack">
    <h2><BrainCircuit size={18} /> Рекомендованные тренировки</h2>
    {skillSummary.weakest.length ? <div className="stack">
      {skillSummary.weakest.map(s => <div className="record-line" key={s.id}><span>{s.name}</span><strong>{Math.round(s.score!)}</strong></div>)}
    </div> : <Empty>Разберите больше партий, чтобы наполнить карту навыков.</Empty>}
    {frequent.length > 0 && <div className="row wrap">
      {frequent.map(([cat, count]) => <span className="tag" key={cat}>{ERROR_CATEGORIES.find(c => c.id === cat)?.name ?? cat} · {count}</span>)}
    </div>}
    <div className="row wrap">
      <button className="secondary" onClick={() => useLab.getState().go('training')}><Target size={15} /> Центр обучения</button>
      <button className="secondary" onClick={() => useLab.getState().go('coach')}><Sparkles size={15} /> Тренер</button>
    </div>
  </section>
}

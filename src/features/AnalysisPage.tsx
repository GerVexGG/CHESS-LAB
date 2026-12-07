import { useEffect, useMemo, useRef, useState } from 'react'
import { Chess } from 'chess.js'
import { Activity, ArrowRight, Download, GitBranch, Play, Square as Stop } from 'lucide-react'
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fenKey, play, replay, START, validatePosition, variation } from '../core/chess'
import { displayScore, engineSearch, expediteEngine, score, stopEngine } from '../core/engine'
import { ultimatePresets } from '../core/difficulty'
import { forkGame } from '../core/workbench'
import { inspectPosition, moveReasons, positionAlternatives } from '../core/position-report'
import { analyse, copyText, exportFile, useLab } from '../core/store'
import { evaluate, openingName, reviewGame } from '../core/study'
import { HumanEvaluation } from './HumanEvaluation'
import type { AnalysisBranch, AnalysisDocument, EngineResult, Review } from '../core/types'
import { Board, BoardNav, Dialog, Empty, EvaluationRail, Field, NumberField, PageHeader, Toggle, useCorpus, useFlip, useHotkey } from '../ui/common'
import { SplitGrip } from '../ui/SplitGrip'
import { CoachButton } from './AiCoach'

export function AnalysisPage({ playFrom }: { playFrom: (fen: string) => void }) {
  const input = useLab(state => state.analysis)
  const id = useLab(state => state.desks[0].selected) ?? 'analysis'
  return <Analysis key={id} id={id} input={input} playFrom={playFrom} />
}

function Analysis({ id, input, playFrom }: { id: string; input: AnalysisDocument | null; playFrom: (fen: string) => void }) {
  const start = input?.fen ?? START
  const main = input?.moves ?? []
  const saved = useLab(state => state.reviews.find(review => review.id === input?.gameId))
  const archived = useLab(state => state.games.find(game => game.id === input?.gameId))
  const animation = useLab(state => state.settings[0].look.motion)
  const stockfish = useLab(state => state.engines[0])
  const [flip, turn] = useFlip(input?.flip)
  const [branches, setBranches] = useState<AnalysisBranch[]>(input?.branches ?? [])
  const [branch, setBranch] = useState(input?.branch ?? 'main')
  const [at, setAt] = useState(input?.at ?? main.length)
  const [live, setLive] = useState(input?.live ?? true)
  const [depth, setDepth] = useState(input?.depth ?? 14)
  const [count, setCount] = useState(input?.count ?? 3)
  const [result, setResult] = useState<EngineResult>()
  const [progress, setProgress] = useState<number>()
  const [report, setReport] = useState<Review | undefined>(input?.report ?? saved)
  const [error, fail] = useState('')
  const [panel, setPanel] = useState('lines')
  const [unlimited, setUnlimited] = useState(false)
  const [marks, setMarks] = useState(true)
  const [post, setPost] = useState<EngineResult>()
  const [naming, setNaming] = useState(false)
  const [lineName, setLineName] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [compared, setCompared] = useState<{ played: string; best: string }>()
  const job = useRef(0)
  const sequence = branches.find(row => row.id === branch)?.moves ?? main
  const current = useMemo(() => replay(start, sequence.slice(0, at)), [start, sequence, at])
  const variationSan = useMemo(() => variation(start, sequence), [start, sequence])
  const fen = current.fen()
  const busy = progress !== undefined
  const { data: catalog } = useCorpus('openings')
  const positional = useMemo(() => inspectPosition(current), [current])
  const opening = useMemo(() => {
    if (start !== START) return
    const index = new Map(catalog.filter(row => !row.custom).map(row => [row.key, row]))
    return current.history({ verbose: true }).reverse().map(move => index.get(fenKey(move.after))).find(Boolean)
  }, [current, catalog, start])
  const annotated = input?.annotations?.filter(row => row.branch === branch && row.ply === at) ?? []
  const alternatives = useMemo(() => positionAlternatives(current, result?.lines ?? []), [current, result])
  const suggested = result?.lines[0]?.pv[0]
  const explanation = useMemo(() => suggested ? moveReasons(current, suggested) : undefined, [current, suggested])
  useEffect(() => { useLab.getState().patchAnalysis(id, { branches, branch, at, depth, count, live, flip, report }) },
    [id, branches, branch, at, depth, count, live, flip, report])
  useEffect(() => {
    setPost(undefined)
    if (!suggested || !explanation || panel !== 'position' || !explanation.child.moves().length) return
    let active = true
    const delay = setTimeout(() => void engineSearch('compare-left', { fen: start, moves: [...sequence.slice(0, at), suggested],
      depth, timeMs: 330, multiPv: 1, threads: 1 }).then(value => { if (active) setPost(value) }).catch(() => undefined), 100)
    return () => { active = false; clearTimeout(delay); stopEngine('compare-left') }
  }, [suggested, fen, panel, depth])
  const analysePosition = () => setRefresh(n => n + 1)
  useHotkey('ArrowLeft', () => setAt(n => Math.max(0, n - 1)))
  useHotkey('ArrowRight', () => setAt(n => Math.min(sequence.length, n + 1)))
  useEffect(() => {
    setResult(undefined)
    setCompared(undefined)
    if (!stockfish || busy || unlimited || !live && !refresh) return
    let valid = true
    const timer = setTimeout(() => void evaluate(start, sequence.slice(0, at), depth, 520, count)
      .then(value => { if (valid) setResult(value) })
      .catch(error => { if (valid && String(error) !== 'cancelled') fail(String(error)) }), 150)
    return () => { valid = false; clearTimeout(timer); stopEngine('analysis') }
  }, [fen, depth, count, live, stockfish, busy, refresh, unlimited])
  useEffect(() => {
    if (!unlimited) return
    let active = true
    const { threads, hash } = ultimatePresets.unlimited
    void engineSearch('analysis', { fen: start, moves: sequence.slice(0, at), entry: { id: 'stockfish', name: 'Stockfish 19',
      adapter: 'uci', disabled: false, options: {} }, maximum: true, infinite: true, multiPv: 1, threads, hash }, false)
      .then(result => { if (active) { setResult(result); setUnlimited(false) } }).catch(error => {
        if (active) { fail(String(error)); setUnlimited(false) }
      })
    return () => { active = false; stopEngine('analysis') }
  }, [unlimited, fen])
  useEffect(() => () => { job.current++; stopEngine('analysis'); stopEngine('full-analysis') }, [])

  function addBranch(steps: string[]) {
    const board = new Chess(fen)
    const valid: string[] = []
    for (const step of steps) {
      if (!play(board, step)) break
      valid.push(step)
    }
    if (!valid.length) return false
    if (sequence[at] === valid[0] && valid.length === 1) { setAt(at + 1); return true }
    const moves = [...sequence.slice(0, at), ...valid]
    const existing = branches.find(b => b.moves.length === moves.length && b.moves.every((m, i) => m === moves[i]))
    const id = existing?.id ?? crypto.randomUUID()
    if (!existing) setBranches(rows => [...rows, { id, parent: branch, at, moves, label: variation(fen, valid).join(' ') }])
    setBranch(id)
    setAt(moves.length)
    return true
  }
  const reportMoves = report?.moves ?? []
  const info = branch === 'main' ? reportMoves.find(row => row.ply === at) : undefined
  const sign = current.turn() === 'w' ? 1 : -1
  const line = result?.lines[0]
  const chart = reportMoves.map(move => ({ ply: move.ply, score: move.score / 100, san: move.san }))
  const keyMoments = reportMoves.filter(m => m.loss >= 100).sort((a, b) => b.loss - a.loss).slice(0, 10)
  const quality = (loss?: number) => loss === undefined ? '' : loss >= 200 ? 'quality-blunder' : loss >= 100 ? 'quality-error' : loss >= 50 ? 'quality-miss' : 'quality-good'
  const userMoves = archived && !archived.imported ? reportMoves.filter(m => m.color === archived.config.player) : reportMoves
  const accuracy = userMoves.length ? (userMoves.reduce((sum, row) => sum + row.accuracy, 0) / userMoves.length).toFixed(1) : '—'
  function fullReport() {
    if (busy) { job.current++; stopEngine('full-analysis'); setProgress(undefined); return }
    const run = ++job.current
    setProgress(0)
    fail('')
    setTimeout(() => void reviewGame(input?.gameId ?? crypto.randomUUID(), start, main, depth, () => job.current !== run, setProgress)
      .then(rows => {
        if (!rows || job.current !== run) return
        setReport(rows)
        setPanel('report')
        if (input?.gameId) useLab.getState().put('reviews', rows)
      })
      .catch(err => { if (job.current === run && String(err) !== 'cancelled') fail(String(err)) })
      .finally(() => { if (job.current === run) setProgress(undefined) }), 40)
  }
  const reportSection = chart.length > 0 && <section className="stack analysis-report">
      <div className="row between"><h2>Оценка по ходам</h2><small className="muted">Положительная оценка в пользу белых</small></div>
      <div className="review-metrics"><div><small>Результат</small><strong>{archived?.outcome ? archived.outcome.winner === 'w' ? '1 — 0' : archived.outcome.winner === 'b' ? '0 — 1' : '½ — ½' : '—'}</strong></div>
        <div><small>Точность{archived && !archived.imported ? ' игрока' : ''}</small><strong>{accuracy}%</strong></div>
        <div><small>Ошибки и грубые ошибки</small><strong>{userMoves.filter(m => m.loss >= 100).length}</strong></div>
        <button className="secondary" onClick={() => useLab.getState().go('coach')}>Тренировки <ArrowRight size={15} /></button></div>
      <div className="chart"><ResponsiveContainer><AreaChart data={chart} onClick={point => {
        const ply = point.activeLabel
        if (ply != null) { setBranch('main'); setAt(Number(ply)) }
      }}>
        <defs><linearGradient id="analysis-ink" x1="0" x2="0" y1="0" y2="1"><stop stopColor="var(--cyan)" stopOpacity=".33" /><stop offset="1" stopColor="var(--cyan)" stopOpacity=".04" /></linearGradient></defs>
        <CartesianGrid stroke="var(--line)" vertical={false} /><XAxis dataKey="ply" stroke="var(--muted)" /><YAxis stroke="var(--muted)" />
        <ReferenceLine y={0} stroke="var(--dim)" /><Tooltip contentStyle={{ background: 'var(--panel-bg)', borderColor: 'var(--line)' }} formatter={value => [Number(value).toFixed(2), 'Оценка']} />
        <Area dataKey="score" stroke="var(--cyan)" fill="url(#analysis-ink)" strokeWidth={2} isAnimationActive={animation > 0} animationDuration={410 * animation / 100} />
      </AreaChart></ResponsiveContainer></div>
      {keyMoments.length > 0 && <><h3>Ключевые моменты</h3><div className="key-moments">{keyMoments.map(m =>
        <button className={'analysis-moment ' + quality(m.loss)} key={m.ply} onClick={() => { setBranch('main'); setAt(m.ply); document.querySelector('main')?.scrollTo({ top: 0 }) }}>
          <strong>{m.ply} · {m.san}</strong><small>{m.label} · −{m.loss} сп.</small></button>)}</div></>}</section>
  return <><PageHeader title="Лаборатория анализа" subtitle="Оценка Stockfish, варианты и разбор решений">
    <button className="secondary" onClick={() => useLab.getState().go('import')}>Загрузить FEN / PGN</button>
    <button className="secondary" disabled={!stockfish || busy || current.isGameOver()} onClick={() => {
      if (unlimited) void expediteEngine('analysis')
      else { setLive(false); setUnlimited(true) }
    }}>{unlimited ? 'Остановить Ultimate и получить вариант' : 'Ultimate Unlimited'}</button>
    <button className="primary" onClick={fullReport} disabled={!stockfish || !main.length}>{busy ? <Stop size={15} /> : <Activity size={17} />}
      {busy ? 'Остановить · ' + progress + '/' + main.length : 'Разобрать партию'}</button>
  </PageHeader>
    <div className="workspace analysis-workspace">
      <div className="board-column analysis-board">
        <div className="board-with-rail"><EvaluationRail value={line ? score(line) * sign : undefined} label={displayScore(line, sign)} flip={flip} />
          <Board fen={fen} flip={flip} last={sequence[at - 1]} canMove={!busy} playMove={uci => addBranch([uci])}
            pgn={() => replay(start, sequence.slice(0, at)).pgn()}
            marked={panel === 'position' && marks ? Object.fromEntries(
              [...positional.white.hanging, ...positional.black.hanging].map(piece => [piece.square, { boxShadow: 'inset 0 0 0 3px #e97883' }])) : undefined}
            arrows={line?.pv.length ? [{ startSquare: line.pv[0].slice(0, 2), endSquare: line.pv[0].slice(2, 4), color: '#b7e879' }] : []} /></div>
        <BoardNav current={at} last={sequence.length} navigate={setAt} flip={turn} />
      </div>
      <SplitGrip />
      <div className="panel stack analysis-inspector">
        <CoachButton context={{ scope: id + ':' + branch, label: 'Анализ · ' + (opening ? openingName(opening) : 'позиция'),
          start, moves: sequence, ply: at, gameId: input?.gameId, openingId: opening?.id }} text="Объяснить с ИИ" />
        <div className="workspace-tabs" role="tablist" aria-label="Инструменты анализа">
          {[['lines', 'Варианты'], ['position', 'Позиция'], ['report', 'Отчёт']].map(([key, label]) =>
            <button role="tab" key={key} aria-selected={panel === key} onClick={() => setPanel(key)}>{label}</button>)}</div>
        {panel === 'lines' && <>
        <div className="row between"><h2>Stockfish 19</h2><span className="tag green">{line ? 'Глубина ' + line.depth : stockfish ? 'Доступен' : 'Недоступен'}</span></div>
        <Toggle label="Непрерывный анализ" value={live} onChange={value => { setRefresh(0); setLive(value) }} />
        <div className="form-grid"><NumberField label="Глубина" value={depth} min={4} max={30} onChange={setDepth} />
          <NumberField label="Варианты" value={count} min={1} max={8} onChange={setCount} /></div>
        {!live && <button className="secondary" onClick={analysePosition} disabled={!stockfish || busy}>Оценить позицию</button>}
        {error && <p className="error">{error}</p>}
        {result?.lines.map((line, i) => <button key={i} className="pv-line" disabled={!line.pv.length || busy} onClick={() => addBranch(line.pv.slice(0, 8))}>
          <span className="mono">{displayScore(line, sign)}</span><span>{variation(fen, line.pv.slice(0, 8)).join(' ')}</span><ArrowRight size={15} /></button>)}
        <div className="subsection stack"><h3><GitBranch size={16} /> Дерево ходов</h3>
          {branches.length > 0 && <div className="branch-list">
            <button className={'text-button ' + (branch === 'main' ? 'accent' : '')} onClick={() => { setBranch('main'); setAt(main.length) }}>Главная линия</button>
            {branches.map(row => <button key={row.id} title={'Ветвь с полухода ' + row.at} className={'text-button ' + (branch === row.id ? 'accent' : '')}
              style={{ paddingLeft: row.parent === 'main' ? 12 : 24 }} onClick={() => { setBranch(row.id); setAt(row.moves.length) }}>↳ {row.at + 1}. {row.label}</button>)}
          </div>}
          <div className="moves-grid">{variationSan.map((san, i) => <button key={i} className={(at === i + 1 ? 'selected ' : '') + (branch === 'main' ? quality(reportMoves[i]?.loss) : '')} title={reportMoves[i]?.label}
            onClick={() => setAt(i + 1)}><small>{i + 1}</small> {san}</button>)}</div>
        </div>
        {info && <div className={'analysis-moment stack ' + quality(info.loss)}><strong>{info.san} · {info.label}</strong><p className="muted small">{info.note}</p>
          <div className="row wrap"><button className="text-button" onClick={() => playFrom(info.fen)}>Сыграть с этой позиции</button>
            <button className="text-button" onClick={() => setCompared({ played: info.san, best: variation(info.fen, [info.best])[0] ?? info.best })}>Сравнить</button></div>
          {compared && <p className="small mono">{compared.played} → {compared.best} · {info.loss} сп.</p>}</div>}
        </>}
        {panel === 'position' && <div className="stack position-insights">
          <HumanEvaluation key={fen + '/' + at} start={start} moves={sequence.slice(0, at)} played={sequence[at]} game={archived} add={addBranch} />
          <div className="row between"><h2>{opening ? openingName(opening) : positional.phase}</h2>{opening && <span className="tag">{opening.eco}</span>}</div>
          {opening && <small className="muted">{opening.name} · {positional.phase}</small>}
          <div className="record-line"><span>Материальный баланс</span><strong>{positional.material === 0 ? 'Равен' :
            (positional.material > 0 ? 'Белые +' : 'Чёрные +') + Math.abs(positional.material)}</strong></div>
          <Toggle label="Подсветить фигуры под ударом без защиты" value={marks} onChange={setMarks} />
          {[positional.white, positional.black].map(side => <details key={side.side} open>
            <summary>{side.side === 'w' ? 'Белые' : 'Чёрные'}</summary>
            <div className="detail-body stack small">
              <div>Контроль центра: {side.centerControl.join(', ') || 'нет'}</div>
              <div>Атакованные фигуры: {side.attacked.map(row => row.square).join(', ') || 'нет'}</div>
              <div>Без защиты: {side.undefended.map(row => row.square).join(', ') || 'нет'}</div>
              <div>Король {side.king}: {side.shelter} пеш. рядом · {side.pressure.length} атакованных соседних полей</div>
              <div>Проходные: {side.passed.map(row => row.square).join(', ') || 'нет'} · изолированные: {side.isolated.map(row => row.square).join(', ') || 'нет'}</div>
              <div>Сдвоенные пешки: {side.doubledFiles.join(', ') || 'нет'} · фигуры вне первой линии: {side.active.length}</div>
            </div></details>)}
          {explanation && <div className="analysis-moment quality-good stack">
            <strong>{explanation.move.san} · {displayScore(line, sign)} → {explanation.child.isCheckmate() ? 'мат' : displayScore(post?.lines[0], -sign)}</strong>
            <small>Оценки Stockfish. Идеи и угрозы выведены из геометрии позиции и PV.</small>
            <ul>{explanation.lines.map(text => <li key={text}>{text}</li>)}</ul>
            {line && line.pv.length > 1 && <small>Ответ в PV: {variation(fen, line.pv.slice(0, 5)).slice(1).join(' ')}</small>}
          </div>}
          {alternatives.map(row => <button className="pv-line" key={row.label} onClick={() => addBranch(row.line.pv.slice(0, 8))}>
            <span className="mono">{displayScore(row.line, sign)}</span><span>{row.label} · {variation(fen, row.line.pv.slice(0, 3)).join(' ')}</span>
          </button>)}
        </div>}
        {annotated.length > 0 && <div className="analysis-moment quality-good stack">
          {annotated.map((row, index) => <div key={index}><small>{row.nags.join(' ')} {row.clock ? '· часы ' + row.clock : ''}</small>
            {row.comments.map((comment, i) => <p key={i}>{comment}</p>)}</div>)}
        </div>}
        {panel === 'report' && !chart.length && <Empty>Разберите партию, чтобы увидеть оценку по ходам.</Empty>}
        {panel === 'report' && reportSection}
        <div className="row wrap"><button className="secondary" onClick={() => playFrom(fen)}><Play size={15} /> Играть позицию</button>
          {archived && branch === 'main' && <button className="text-button" onClick={() => {
            const state = useLab.getState()
            state.runGame(forkGame(archived, at, 'Из анализа · ' + at, state.settings[0].guide))
          }}>Продолжить с историей</button>}
          <button className="text-button" onClick={() => void copyText(fen).catch(err => fail(String(err)))}>FEN</button>
          <button className="text-button" onClick={() => exportFile('chess-lab-analysis.json', JSON.stringify({ start, main, branches, report }, null, 2), 'application/json')}><Download size={15} /> Отчёт</button></div>
        {start === START && at > 0 && <button className="secondary" onClick={() => setNaming(true)}>Сохранить линию в репертуар</button>}
      </div>
    </div>

    {naming && <Dialog title="Линия репертуара" close={() => setNaming(false)}><div className="modal-body stack">
      <Field label="Название"><input value={lineName} maxLength={100} onChange={e => setLineName(e.target.value)} /></Field>
      <button className="primary" disabled={!lineName.trim()} onClick={() => {
        const state = useLab.getState()
        const id = crypto.randomUUID()
        state.put('customOpenings', { id, name: lineName.trim(), eco: '—', moves: sequence.slice(0, at), key: fenKey(fen), custom: true })
        state.put('openings', { id, favorite: false, repertoire: true, stage: 0, due: 0, successes: 0, failures: 0 })
        state.notify('Вариант сохранён в репертуаре')
        setNaming(false)
      }}>Сохранить вариант</button>
    </div></Dialog>}
  </>
}

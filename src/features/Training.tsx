import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronRight, Crosshair, Flag, History, Lightbulb, RotateCcw, SkipForward, Star, Timer } from 'lucide-react'
import { type Color } from 'chess.js'
import { automaticOutcome, replay, sideName } from '../core/chess'
import { engineSearch, stopEngine } from '../core/engine'
import { formatClock } from '../core/game'
import { seriesRating, themes } from '../core/study'
import type { Puzzle } from '../core/types'
import { analyse, useLab } from '../core/store'
import { sound } from '../ui/sound'
import { Board, BoardNav, Dialog, Empty, Field, IconButton, PageHeader, Toggle, useCorpus, useFlip } from '../ui/common'
import { moveReasons } from '../core/position-report'
import { favoriteIds, FAVORITES_ID, toggleFavorite } from '../training/puzzles'
import { SplitGrip } from '../ui/SplitGrip'
import { CoachButton } from './AiCoach'

export function TacticsPage({ playFrom }: { playFrom: (fen: string) => void }) {
  const { data, error } = useCorpus('puzzles')
  const { attempts, puzzleId, puzzleTheme } = useLab()
  const [theme, setTheme] = useState(puzzleTheme ?? 'mixed')
  const [sort, setSort] = useState('adaptive')
  const [retry, setRetry] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const [selection, select] = useState<string>()
  const [series, setSeries] = useState(0)
  const [round, setRound] = useState(0)
  const [showHistory, setShowHistory] = useState(false)
  const rating = useMemo(() => seriesRating(attempts), [attempts])
  const goal = useRef(rating)
  const list = useMemo(() => {
    const outcomes = new Map([...attempts].sort((a, b) => a.at - b.at).map(row => [row.puzzleId, row.success]))
    const rows = data.filter(p => (theme === 'mixed' || p.themes.includes(theme)) && (!retry || outcomes.get(p.id) === false))
    return rows.sort((a, b) => sort === 'low' ? a.rating - b.rating : sort === 'high' ? b.rating - a.rating :
      Number(outcomes.get(a.id) === true) - Number(outcomes.get(b.id) === true) ||
      Math.abs(a.rating - goal.current) - Math.abs(b.rating - goal.current))
  }, [data, theme, sort, retry, attempts])
  const chosen = data.find(p => p.id === (selection ?? puzzleId)) ?? list[0]
  useEffect(() => { if (!selection && chosen) select(chosen.id) }, [chosen, selection])
  function next() {
    const i = list.findIndex(p => p.id === chosen?.id)
    select(list[(i + 1) % list.length]?.id)
    setRound(n => n + 1)
  }
  function filters(action: () => void) {
    select(undefined)
    useLab.setState({ puzzleId: undefined, puzzleTheme: undefined })
    action()
  }
  return <><PageHeader title="Тактические задачи" subtitle="Решайте комбинации из локальной базы Lichess">
    <button className="secondary" onClick={() => setShowHistory(v => !v)}><History size={17} /> {showHistory ? 'Скрыть историю' : 'История попыток'}</button>
  </PageHeader>
    <div className="filter-bar training-filters">
      <Field label="Тема"><select value={theme} onChange={e => filters(() => setTheme(e.target.value))}>{Object.entries(themes).map(([id, title]) => <option value={id} key={id}>{title}</option>)}</select></Field>
      <Field label="Сложность"><select value={sort} onChange={e => filters(() => { goal.current = rating; setSort(e.target.value) })}>
        <option value="adaptive">По моему рейтингу</option><option value="low">От простых к сложным</option><option value="high">От сложных к простым</option></select></Field>
      <Field label="Лимит"><select value={seconds} onChange={e => { setSeconds(Number(e.target.value)); setRound(n => n + 1) }}>
        <option value={0}>Без времени</option><option value={30}>30 секунд</option><option value={60}>1 минута</option><option value={180}>3 минуты</option></select></Field>
      <Toggle label="Только нерешённые" value={retry} onChange={v => filters(() => setRetry(v))} />
    </div>
    {error ? <Empty>{error}</Empty> : !chosen ? <Empty>{data.length ? 'Нет задач с такими фильтрами.' : 'Открываем локальную базу…'}</Empty>
      : <PuzzleBoard key={chosen.id + ':' + round} puzzle={chosen} timer={seconds} count={list.length} rating={attempts.length ? rating : undefined}
        series={series} next={next} restart={() => setRound(n => n + 1)} onWin={() => setSeries(n => n + 1)} onFail={() => setSeries(0)} playFrom={playFrom} />}
    {showHistory && <Dialog title="История попыток" close={() => setShowHistory(false)}><div className="modal-body stack">
      {attempts.slice(0, 60).map(a => <button className="record-link" key={a.id} onClick={() => { select(a.puzzleId); setRound(n => n + 1); setShowHistory(false) }}>
        <span>{themes[a.themes.find(theme => themes[theme]) ?? ''] ?? a.puzzleId}</span><small>{a.success ? 'Решена' : 'Ошибка'}{a.hinted ? ' · с подсказкой' : ''} · {a.seconds} с · {a.rating}</small><ChevronRight size={16} /></button>)}
      {!attempts.length && <Empty>Попыток ещё нет.</Empty>}</div></Dialog>}
  </>
}

function PuzzleBoard({ puzzle, timer, count, rating, series, next, restart, onWin, onFail, playFrom }: {
  puzzle: Puzzle; timer: number; count: number; rating?: number; series: number; next: () => void; restart: () => void; onWin: () => void; onFail: () => void
  playFrom: (fen: string) => void
}) {
  const [cursor, setCursor] = useState(1)
  const [status, setStatus] = useState<'active' | 'solved' | 'expired' | 'revealed'>('active')
  const [note, setNote] = useState('')
  const [hint, showHint] = useState(false)
  const [lastTry, setLastTry] = useState<{ at: number; uci: string; correct: boolean }>()
  const conceal = useLab(state => state.settings[0].concealThemes)
  const [now, setNow] = useState(Date.now())
  const [started] = useState(Date.now())
  const puzzleSets = useLab(state => state.puzzleSets)
  const favorite = favoriteIds(puzzleSets).has(puzzle.id)
  const lastFailure = useRef(false)
  const usedHint = useRef(false)
  const board = useMemo(() => replay(puzzle.fen, puzzle.moves.slice(0, cursor)), [puzzle, cursor])
  const [side] = useState(board.turn())
  const [flip, turn] = useFlip(side === 'b')
  const left = Math.max(0, timer * 1000 - (now - started))
  function record(success: boolean) {
    if (!success && lastFailure.current) return
    if (!success) lastFailure.current = true
    useLab.getState().put('attempts', { id: crypto.randomUUID(), puzzleId: puzzle.id, at: Date.now(), success,
      hinted: usedHint.current, seconds: Math.max(1, Math.round((Date.now() - started) / 1000)), rating: puzzle.rating, themes: puzzle.themes })
    sound(success ? 'correct' : 'mistake')
    if (success) onWin()
    else onFail()
  }
  useEffect(() => {
    if (!timer || status !== 'active') return
    const interval = setInterval(() => {
      const time = Date.now()
      setNow(time)
      if (time - started >= timer * 1000) {
        record(false)
        setStatus('expired')
        setNote('Время истекло. Повторите задачу или посмотрите решение.')
      }
    }, 200)
    return () => clearInterval(interval)
  }, [timer, started, status])
  const expected = puzzle.moves[cursor]
  const reviewing = status === 'solved' || status === 'revealed'
  const detail = useMemo(() => (reviewing || hint) && expected ? moveReasons(board, expected) : undefined, [reviewing, hint, board, expected])
  const arrow = (uci: string, color: string) => ({ startSquare: uci.slice(0, 2), endSquare: uci.slice(2, 4), color })
  return <div className="workspace tactics-workspace">
    <div className="board-column">
      <div className="player-line"><span className="section-icon cyan"><Crosshair size={16} /></span><div><strong>{sideName(side)} ходят</strong><small>Lichess · {puzzle.id}</small></div>
        {timer > 0 && <time className="mono">{formatClock(left)}</time>}</div>
      <Board fen={board.fen()} flip={flip} last={puzzle.moves[cursor - 1]} canMove={status === 'active'} playMove={uci => {
        if (timer && Date.now() - started >= timer * 1000) return false
        if (uci !== expected) {
          record(false); setLastTry({ at: cursor, uci, correct: false })
          setNote('Этот ход не совпадает с решением. Можно проверить его в анализе.')
          return false
        }
        const next = Math.min(cursor + 2, puzzle.moves.length)
        setLastTry({ at: cursor, uci, correct: true })
        setCursor(next); setNote(''); showHint(false)
        if (next >= puzzle.moves.length) { setStatus('solved'); record(true) }
        return true
      }} arrows={[
        ...(detail && expected ? [arrow(expected, '#9fd651')] : []),
        ...(lastTry && (lastTry.correct && !reviewing || lastTry.at === cursor) ?
          [arrow(lastTry.uci, lastTry.correct ? '#9fd651' : '#ef6e70')] : []),
      ]} />
      {reviewing ? <BoardNav current={cursor} last={puzzle.moves.length} navigate={setCursor} flip={turn} /> :
        <div className="board-nav"><span className="muted small">{puzzle.rating} · {count.toLocaleString()} задач в подборке</span><IconButton title="Перевернуть доску" action={turn}>⇅</IconButton></div>}
    </div>
    <SplitGrip />
    <div className="panel stack tactics-console">
      <div className="row between"><h2>Упражнение</h2><div className="row"><span className="tag green">{puzzle.rating}</span>
        <IconButton title={favorite ? 'Убрать из избранного' : 'В избранное'} action={() => {
          const state = useLab.getState()
          const record = toggleFavorite(state.puzzleSets, puzzle.id)
          if (record) state.put('puzzleSets', record)
          else state.remove('puzzleSets', FAVORITES_ID)
        }}>
          <Star size={17} fill={favorite ? 'currentColor' : 'none'} /></IconButton></div></div>
      {puzzleSets.some(set => !set.favorite) && <Field label="Добавить или убрать из подборки">
        <select value="" onChange={event => {
          const state = useLab.getState()
          const set = state.puzzleSets.find(row => row.id === event.target.value)
          if (!set) return
          const exists = set.puzzleIds.includes(puzzle.id)
          state.put('puzzleSets', { ...set, puzzleIds: exists ? set.puzzleIds.filter(id => id !== puzzle.id) : [...set.puzzleIds, puzzle.id] })
        }}>
          <option value="">Выберите подборку</option>
          {puzzleSets.filter(set => !set.favorite).map(set => <option key={set.id} value={set.id}>
            {set.puzzleIds.includes(puzzle.id) ? 'Убрать · ' : 'Добавить · '}{set.name}
          </option>)}
        </select>
      </Field>}
      <CoachButton context={{ scope: 'puzzle:' + puzzle.id, label: 'Тактика · ' + puzzle.id, start: puzzle.fen, moves: puzzle.moves.slice(0, cursor),
        training: { label: 'Тактическое упражнение', hidden: status === 'active', solution: status === 'active' ? undefined : puzzle.moves.slice(cursor) } }}
        text={status === 'active' ? 'Подсказка ИИ-тренера' : 'Обсудить решение с ИИ'} />
      {(!conceal || status !== 'active') && <div className="row wrap">{puzzle.themes.filter(theme => themes[theme]).slice(0, 6).map(theme => <span className="tag" key={theme}>{themes[theme]}</span>)}</div>}
      <div className="metrics-row streak-metrics"><div><strong>{rating ?? '—'}</strong><small>Рейтинг задач</small></div><div><strong>{series}</strong><small>Серия решений</small></div></div>
      {status === 'solved' && <div className="positive row exercise-feedback exercise-success"><Check size={18} /> Задача решена</div>}
      {note && <p className="muted exercise-feedback">{note}</p>}
      {detail && <div className="subsection stack"><h3>{detail.move.san}</h3>{detail.lines.map(line => <p className="small" key={line}>{line}</p>)}</div>}
      {lastTry && !lastTry.correct && <button className="text-button" onClick={() =>
        analyse(puzzle.fen, [...puzzle.moves.slice(0, lastTry.at), lastTry.uci])}>Проверить мой ход в анализе</button>}
      <button className="primary" onClick={next}><SkipForward size={16} /> Следующая задача</button>
      <button className="secondary" disabled={!expected || status !== 'active'} onClick={() => { showHint(true); usedHint.current = true }}><Lightbulb size={17} /> Подсказка</button>
      <button className="secondary" onClick={restart}><RotateCcw size={16} /> Повторить</button>
      {status !== 'solved' && status !== 'revealed' && <button className="text-button" onClick={() => {
        record(false); setCursor(1); setStatus('revealed'); setNote('Переключайте полуходы под доской, чтобы разобрать решение по шагам.')
      }}>Показать решение</button>}
      <button className="text-button" onClick={() => analyse(puzzle.fen, puzzle.moves.slice(0, cursor))}>Открыть в анализе <ChevronRight size={15} /></button>
      <button className="text-button" onClick={() => playFrom(board.fen())}>Играть из позиции <ChevronRight size={15} /></button>
    </div>
  </div>
}

export const endgameLessons = [
  { id: 'queen', name: 'Мат ферзём', goal: 'Оттесните короля к краю и поставьте мат.', fen: '8/5k2/8/8/3K4/8/4Q3/8 w - - 0 1', turns: 25, outcome: 'mate' },
  { id: 'rook', name: 'Мат ладьёй', goal: 'Ограничьте короля ладьёй, приблизьте своего короля и поставьте мат.', fen: '8/5k2/8/8/3K4/8/4R3/8 w - - 0 1', turns: 30, outcome: 'mate' },
  { id: 'opposition', name: 'Оппозиция', goal: 'Займите ключевое поле королём и проведите пешку.', fen: '4k3/8/4K3/4P3/8/8/8/8 w - - 0 1', turns: 18, outcome: 'win' },
  { id: 'pawn', name: 'Пешечный эндшпиль', goal: 'Используйте короля, чтобы обеспечить превращение.', fen: '8/5k2/8/4K3/4P3/8/8/8 w - - 0 1', turns: 24, outcome: 'win' },
  { id: 'passed', name: 'Проходная пешка', goal: 'Рассчитайте гонку пешек и доведите пешку до превращения.', fen: '8/7k/8/P7/3K3p/8/8/8 w - - 0 1', turns: 15, outcome: 'win' },
  { id: 'lucena', name: 'Ладейное окончание', goal: 'Используйте ладью, чтобы укрыть короля от шахов и провести пешку.', fen: '1K6/1P2k3/8/8/8/8/5R2/r7 w - - 0 1', turns: 35, outcome: 'mate' },
  { id: 'bishop', name: 'Слоновое окончание', goal: 'Поддержите проходную и добейтесь превращения или мата.', fen: '6k1/8/5KP1/8/2B5/7b/8/8 w - - 0 1', turns: 24, outcome: 'win' },
  { id: 'knight', name: 'Коневое окончание', goal: 'Помогите пешке пройти, учитывая темпы коня.', fen: '7k/8/5K1P/3N4/8/4n3/8/8 w - - 0 1', turns: 25, outcome: 'win' },
  { id: 'twoBishops', name: 'Мат двумя слонами', goal: 'Оттесните короля в угол и поставьте мат двумя слонами.', fen: '8/8/8/8/8/4B3/2B5/K6k w - - 0 1', turns: 35, outcome: 'mate' },
  { id: 'bishopKnight', name: 'Мат слоном и конём', goal: 'Загоните короля в угол цвета слона и поставьте мат слоном и конём.', fen: '8/8/8/8/8/8/8/K1BN3k w - - 0 1', turns: 45, outcome: 'mate' },
  { id: 'hold', name: 'Практика защиты', goal: 'Сохраните ладью и избегайте мата 18 ходов или добейтесь ничьей.', fen: '8/8/8/8/3k4/5r2/4p3/R5K1 w - - 0 1', turns: 18, outcome: 'hold' },
]

export function EndgamesPage({ playFrom }: { playFrom: (fen: string) => void }) {
  const [id, choose] = useState('queen')
  const [round, replayLesson] = useState(0)
  const lesson = endgameLessons.find(item => item.id === id)!
  const results = useLab(state => state.endgames)
  const success = new Set(results.filter(result => result.success).map(result => result.lesson)).size
  return <><PageHeader title="Тренировка эндшпилей" subtitle="Практические позиции против Stockfish">
    <span className="tag green">{success} / {endgameLessons.length} пройдено</span>
  </PageHeader>
    <div className="filter-bar"><Field label="Упражнение"><select value={id} onChange={e => choose(e.target.value)}>{endgameLessons.map(o => <option value={o.id} key={o.id}>{o.name}</option>)}</select></Field>
      <button className="secondary" onClick={() => replayLesson(n => n + 1)}><RotateCcw size={16} /> Начать заново</button></div>
    <Endgame key={id + ':' + round} lesson={lesson} playFrom={playFrom} />
  </>
}

function Endgame({ lesson, playFrom }: { lesson: typeof endgameLessons[number]; playFrom: (fen: string) => void }) {
  const [moves, setMoves] = useState<string[]>([])
  const [ended, setEnded] = useState<string>()
  const [failure, fail] = useState('')
  const [hint, setHint] = useState('')
  const [retry, setRetry] = useState(0)
  const [cursor, setCursor] = useState<number>()
  const [flip, turn] = useFlip()
  const stockfish = useLab(state => state.engines[0])
  const syzygy = useLab(state => state.settings[0].syzygy)
  const board = useMemo(() => replay(lesson.fen, moves), [lesson, moves])
  const viewed = useMemo(() => cursor == null ? board : replay(lesson.fen, moves.slice(0, cursor)), [board, lesson, moves, cursor])
  const hintDetail = hint && cursor == null ? moveReasons(board, hint) : undefined
  const opponent = board.turn() === 'b'
  const update = (uci: string) => {
    const steps = [...moves, uci]
    const child = replay(lesson.fen, steps)
    const move = child.history({ verbose: true }).at(-1)
    if (child.history().length !== steps.length || !move) return false
    setMoves(steps)
    setHint('')
    const result = automaticOutcome(child)
    const limit = Math.ceil(steps.length / 2) >= lesson.turns && child.turn() === 'w'
    const promotion = lesson.outcome === 'win' && move.promotion && move.color === 'w'
    if (result || limit || promotion) {
      const held = lesson.outcome === 'hold' && (result ? !result.winner : limit && child.findPiece({ type: 'r', color: 'w' }).length > 0)
      const success = result?.winner === 'w' || Boolean(promotion || held)
      setEnded(success ? 'Цель достигнута' : result?.reason ?? 'Лимит ходов исчерпан')
      useLab.getState().put('endgames', { id: crypto.randomUUID(), lesson: lesson.id, at: Date.now(), success })
    }
    return true
  }
  useEffect(() => {
    if (!opponent || ended || !stockfish) return
    let active = true
    void engineSearch('practice', { fen: lesson.fen, moves, depth: 15, timeMs: 430, multiPv: 1 }).then(result => {
      if (active && result.bestMove) update(result.bestMove)
      else if (active) fail('Движок не вернул ответ.')
    }).catch(err => { if (active) fail(String(err)) })
    return () => { active = false; stopEngine('practice') }
  }, [moves, opponent, ended, stockfish, retry])
  return <div className="workspace endgame-workspace">
    <div className="board-column"><Board fen={viewed.fen()} flip={flip} last={moves[(cursor ?? moves.length) - 1]} canMove={stockfish && !ended && !opponent && cursor == null} playMove={update}
      arrows={hintDetail ? [{ startSquare: hint.slice(0, 2), endSquare: hint.slice(2, 4), color: '#bdee79' }] : []} />
      <BoardNav current={cursor ?? moves.length} last={moves.length} navigate={at => setCursor(at === moves.length ? undefined : at)} flip={turn} /></div>
    <SplitGrip />
    <div className="panel stack"><div className="section-icon"><Flag size={18} /></div><h2>{lesson.name}</h2><p className="muted">{lesson.goal}</p>
      <CoachButton context={{ scope: 'endgame:' + lesson.id, label: lesson.name, start: lesson.fen, moves, ply: cursor,
        training: { label: lesson.goal, hidden: !ended } }} text="ИИ-тренер эндшпиля" />
      <p className="row small"><Timer size={15} /> До {lesson.turns} ходов</p>
      <span className="tag">{syzygy ? 'Настроен путь к Syzygy' : 'Оценка движком · Syzygy не подключены'}</span>
      <div className="game-state"><strong>{ended || (opponent ? 'Ход Stockfish' : 'Ваш ход')}</strong></div>
      {!stockfish && <Empty>Движок Stockfish недоступен.</Empty>}
      {failure && <><p className="error">{failure}</p><button className="secondary" onClick={() => { fail(''); setRetry(n => n + 1) }}>Повторить запрос</button></>}
      <button className="secondary" disabled={!stockfish || opponent || Boolean(ended)} onClick={() => void engineSearch('coach', {
        fen: lesson.fen, moves, depth: 16, timeMs: 430, multiPv: 1,
      }).then(result => setHint(result.bestMove ?? '')).catch(err => fail(String(err)))}><Lightbulb size={17} /> Подсказка</button>
      {hintDetail && <div className="subsection stack"><h3>{hintDetail.move.san}</h3>{hintDetail.lines.map(line => <p className="small" key={line}>{line}</p>)}</div>}
      <button className="text-button" onClick={() => analyse(lesson.fen, moves, cursor)}>Разобрать в лаборатории <ChevronRight size={16} /></button>
      <button className="text-button" onClick={() => playFrom(viewed.fen())}>Играть из позиции <ChevronRight size={15} /></button>
    </div>
  </div>
}

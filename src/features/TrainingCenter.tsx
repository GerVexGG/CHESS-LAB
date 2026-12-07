import { useMemo, useState } from 'react'
import {
  AlertTriangle, ArrowRight, BookOpen, BrainCircuit, CalendarClock, Check, ChevronRight,
  Flag, Lightbulb, ListPlus, Play, Plus, Sparkles, Star, Target, Trash2, TrendingUp,
} from 'lucide-react'
import { replay, variation } from '../core/chess'
import { engineSearch, score } from '../core/engine'
import { analyse, useLab } from '../core/store'
import { Board, BoardNav, Empty, Field, PageHeader, useCorpus, useFlip } from '../ui/common'
import { SplitGrip } from '../ui/SplitGrip'
import { CoachButton } from './AiCoach'
import {
  ERROR_CATEGORIES, classifyErrors, computeSkills, dueCards, errorBreakdown, exerciseFromError,
  favoriteIds, generatePlan, checkExerciseMove, openingGaps, recordAttempt, newCollection,
  renameCollection, scheduleReview, skillsSummary,
  type ClassifiedError, type Exercise, type SkillProfile,
} from '../training'
import type { Opening, Puzzle } from '../core/types'
import { endgameLessons } from './Training'

type Section = 'today' | 'skills' | 'errors' | 'tactics' | 'openings' | 'endgames' | 'practice' | 'progress'

const SECTIONS: [Section, string][] = [
  ['today', 'Сегодня'], ['skills', 'Карта навыков'], ['errors', 'Мои ошибки'], ['tactics', 'Тактика'],
  ['openings', 'Дебюты'], ['endgames', 'Эндшпили'], ['practice', 'Практика'], ['progress', 'Прогресс'],
]

export function TrainingCenter({ playFrom }: { playFrom: (fen: string) => void }) {
  const [section, setSection] = useState<Section>('today')
  const state = useLab()
  const { data: puzzles } = useCorpus('puzzles')
  const { data: catalog } = useCorpus('openings')

  const skills = useMemo(() => computeSkills({
    games: state.games, reviews: state.reviews, attempts: state.attempts,
    openings: state.openings, endgames: state.endgames,
  }), [state.games, state.reviews, state.attempts, state.openings, state.endgames])
  const errors = useMemo(() => classifyErrors(state.games, state.reviews), [state.games, state.reviews])
  const repertoireIds = useMemo(() => new Set(state.openings.filter(row => row.repertoire).map(row => row.id)), [state.openings])
  const due = useMemo(() => dueCards(state.srs), [state.srs])

  return <><PageHeader title="Центр обучения" subtitle="Персональная система тренировок на основе ваших партий">
    <div className="row wrap">
      {due.length > 0 && <button className="primary" onClick={() => setSection('practice')}><Play size={16} /> Повторить {due.length} карточки</button>}
      <button className="secondary" onClick={() => useLab.getState().go('coach')}>Тренер <ArrowRight size={15} /></button>
    </div>
  </PageHeader>
    <div className="segmented training-sections">{SECTIONS.map(([id, label]) =>
      <button key={id} className={section === id ? 'selected' : ''} onClick={() => setSection(id)}>{label}</button>)}</div>
    <div className="training-body">
      {section === 'today' && <TodaySection skills={skills} errors={errors} due={due} puzzles={puzzles} catalog={catalog} repertoireIds={repertoireIds} onNavigate={setSection} playFrom={playFrom} />}
      {section === 'skills' && <SkillsSection skills={skills} />}
      {section === 'errors' && <ErrorsSection errors={errors} onNavigate={setSection} />}
      {section === 'tactics' && <TacticsSection puzzles={puzzles} />}
      {section === 'openings' && <OpeningsSection catalog={catalog} repertoireIds={repertoireIds} />}
      {section === 'endgames' && <EndgamesSection />}
      {section === 'practice' && <PracticeSection errors={errors} playFrom={playFrom} />}
      {section === 'progress' && <ProgressSection skills={skills} errors={errors} />}
    </div>
  </>
}

// ---------------------------------------------------------------------------
// Сегодня
// ---------------------------------------------------------------------------
function TodaySection({ skills, errors, due, puzzles, catalog, repertoireIds, onNavigate, playFrom }: {
  skills: SkillProfile[]; errors: ClassifiedError[]; due: ReturnType<typeof dueCards>;
  puzzles: Puzzle[]; catalog: Opening[];
  repertoireIds: Set<string>; onNavigate: (s: Section) => void; playFrom: (fen: string) => void
}) {
  const { srs, studyPlans, put } = useLab()
  const [minutes, setMinutes] = useState(20)
  const summary = skillsSummary(skills)
  const plan = useMemo(() => generatePlan(minutes, {
    skills, cards: srs, errors, puzzles, openings: catalog, repertoireIds, now: Date.now(),
  }), [minutes, skills, srs, errors, puzzles, catalog, repertoireIds])
  return <div className="stack today-grid">
    <section className="panel stack">
      <h2><CalendarClock size={18} /> План на занятие</h2>
      <Field label="Длительность"><select value={minutes} onChange={e => setMinutes(Number(e.target.value))}>
        {[5, 10, 15, 20, 30, 45, 60].map(m => <option key={m} value={m}>{m} минут</option>)}</select></Field>
      {plan.starter && <p className="muted small">Пока данных мало, поэтому составлен прозрачный стартовый план. Он будет уточняться по мере накопления результатов.</p>}
      <div className="stack plan-segments">{plan.segments.map((segment, i) =>
        <div className="plan-row" key={i}><span className="tag mono">{segment.minutes}′</span><div><strong>{segment.title}</strong><small className="muted">{segment.reason}</small></div></div>)}</div>
      <button className="primary" onClick={() => put('studyPlans', plan)}><Sparkles size={16} /> Сохранить план</button>
    </section>
    <section className="panel stack">
      <h2><Target size={18} /> Сводка</h2>
      {summary.averageScore != null
        ? <div className="record-line"><span>Средний уровень навыков</span><strong>{summary.averageScore.toFixed(0)}</strong></div>
        : <p className="muted small">Разберите партию или решите задачи, чтобы карта навыков наполнилась.</p>}
      <div className="record-line"><span>Карточек к повторению</span><strong>{due.length}</strong></div>
      <div className="record-line"><span>Существенных ошибок найдено</span><strong>{errors.length}</strong></div>
      <div className="row wrap">
        <button className="secondary" onClick={() => onNavigate('practice')}><Play size={15} /> Практика</button>
        <button className="secondary" onClick={() => onNavigate('skills')}><BrainCircuit size={15} /> Навыки</button>
        <button className="secondary" onClick={() => playFrom('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1')}><Play size={15} /> Новая партия</button>
      </div>
    </section>
  </div>
}

// ---------------------------------------------------------------------------
// Карта навыков
// ---------------------------------------------------------------------------
function SkillsSection({ skills }: { skills: SkillProfile[] }) {
  const summary = skillsSummary(skills)
  return <div className="stack">
    {summary.missing.length === skills.length && <Empty>Пока нет данных для оценки навыков. Сыграйте партию, разберите её или решите несколько задач.</Empty>}
    <div className="skill-grid">
      {skills.map(skill => <section className={'panel stack skill-card ' + (skill.score == null ? 'empty-skill' : '')} key={skill.id}>
        <div className="row between"><strong>{skill.name}</strong>
          <span className={'confidence-dot ' + skill.level} title={'Уверенность оценки: ' + skill.level} /></div>
        <p className="muted small">{skill.description}</p>
        {skill.score != null
          ? <><div className="skill-meter"><i style={{ width: Math.round(skill.score) + '%' }} /></div>
            <div className="row between small"><span className="mono">{Math.round(skill.score)}</span>
              <span className="muted">выборка {skill.sampleSize}</span></div>
            {skill.delta != null && <span className={'tag ' + (skill.delta >= 0 ? 'green' : 'danger')}>{skill.delta >= 0 ? '+' : ''}{Math.round(skill.delta)} за 30 дней</span>}
            <ul className="small muted">{skill.evidence.map((line, i) => <li key={i}>{line}</li>)}</ul></>
          : <Empty>Нет данных для оценки.</Empty>}
        {skill.recommendations.length > 0 && <div className="row wrap">{skill.recommendations.slice(0, 2).map((r, i) => <span className="tag" key={i}>{r}</span>)}</div>}
      </section>)}
    </div>
    {summary.weakest.length > 0 && <section className="panel stack">
      <h2><TrendingUp size={18} /> Слабые навыки</h2>
      {summary.weakest.map(skill => <div className="record-line" key={skill.id}><span>{skill.name}</span><strong>{Math.round(skill.score!)}</strong></div>)}
    </section>}
  </div>
}

// ---------------------------------------------------------------------------
// Мои ошибки
// ---------------------------------------------------------------------------
function ErrorsSection({ errors, onNavigate }: { errors: ClassifiedError[]; onNavigate: (s: Section) => void }) {
  const { exercises, put } = useLab()
  const [filter, setFilter] = useState('all')
  const breakdown = useMemo(() => errorBreakdown(errors), [errors])
  const rows = errors.filter(error => filter === 'all' || error.category === filter)
  const exerciseKeys = new Set(exercises.map(e => e.fen + ':' + e.moves[0]))
  function create(error: ClassifiedError) {
    const game = useLab.getState().games.find(g => g.id === error.gameId)
    put('exercises', exerciseFromError(game, error))
    useLab.getState().notify('Упражнение создано')
  }
  return <div className="stack">
    {!errors.length && <Empty>Ошибок пока нет. Разберите свою партию в анализе, чтобы найти ошибки по ходам.</Empty>}
    {errors.length > 0 && <>
      <div className="filter-bar">
        <Field label="Категория"><select value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="all">Все ошибки</option>{ERROR_CATEGORIES.map(cat => <option key={cat.id} value={cat.id}>{cat.name}</option>)}</select></Field>
        <Field label="Всего"><span className="tag">{errors.length}</span></Field>
      </div>
      <div className="error-breakdown">{ERROR_CATEGORIES.map(cat => {
        const count = breakdown.byCategory.get(cat.id)?.count ?? 0
        if (!count) return null
        return <button className="tag" key={cat.id} onClick={() => setFilter(cat.id)}>{cat.name} · {count}</button>
      })}</div>
      <div className="error-list">{rows.slice(0, 60).map(error => {
        const saved = exerciseKeys.has(error.fen + ':' + error.best)
        return <div className="panel error-row" key={error.gameId + ':' + error.ply}>
          <div className="stack">
            <div className="row wrap"><span className="tag danger">{error.label}</span><span className="tag">{ERROR_CATEGORIES.find(c => c.id === error.category)?.name ?? error.category}</span>
              {!error.confirmed && <span className="tag" title="Причина определена по косвенным признакам">приблизительно</span>}</div>
            <p className="small muted">{error.san} · потеря {error.loss} сп. · {error.gameLabel}</p>
            <p className="small">{error.note}</p>
            {error.approximate.length > 0 && <small className="muted">Также похоже на: {error.approximate.map(a => ERROR_CATEGORIES.find(c => c.id === a)?.name ?? a).join(', ')}</small>}
          </div>
          <div className="row wrap">
            <button className="secondary" onClick={() => analyse(error.fen, [error.move], 0, error.gameId)}>Позиция</button>
            <button className="secondary" disabled={saved} onClick={() => create(error)}>{saved ? 'Создано' : 'Создать упражнение'}</button>
          </div>
        </div>
      })}</div>
    </>}
    {exercises.length > 0 && <button className="primary" onClick={() => onNavigate('practice')}>К практике <ArrowRight size={15} /></button>}
  </div>
}

// ---------------------------------------------------------------------------
// Тактика: подборки и избранное
// ---------------------------------------------------------------------------
function TacticsSection({ puzzles }: { puzzles: Puzzle[] }) {
  const { puzzleSets, put, remove } = useLab()
  const [name, setName] = useState('')
  const favs = favoriteIds(puzzleSets)
  const favorites = puzzles.filter(p => favs.has(p.id))
  const collections = puzzleSets.filter(set => !set.favorite)
  const go = (puzzleId: string) => { useLab.setState({ puzzleId, puzzleTheme: undefined }); useLab.getState().go('tactics') }
  return <div className="stack">
    <section className="panel stack">
      <h2><Star size={18} /> Избранное</h2>
      {favorites.length
        ? <div className="error-list">{favorites.slice(0, 30).map(p => <button className="record-link" key={p.id} onClick={() => go(p.id)}>
          <span>{p.id} · {p.rating}</span><small>{p.themes.slice(0, 3).join(', ')}</small><ChevronRight size={15} /></button>)}</div>
        : <Empty>Отмечайте задачи звёздочкой в разделе «Тактика», чтобы собрать избранное.</Empty>}
    </section>
    <section className="panel stack">
      <h2><ListPlus size={18} /> Подборки</h2>
      <div className="row"><Field label="Название"><input value={name} maxLength={60} onChange={e => setName(e.target.value)} placeholder="Название подборки" /></Field>
        <button className="secondary" disabled={!name.trim()} onClick={() => { put('puzzleSets', newCollection(name)); setName('') }}><Plus size={16} /> Создать</button></div>
      {collections.map(set => <div className="record-line" key={set.id}>
        <span>{set.name} · {set.puzzleIds.length}</span>
        <div className="row">
          <button className="text-button" disabled={!set.puzzleIds.length} onClick={() => go(set.puzzleIds[0])}>Открыть</button>
          <button className="text-button" onClick={() => { const n = prompt('Название подборки', set.name); if (n) put('puzzleSets', renameCollection(set, n)) }}>Переименовать</button>
          <button className="text-button danger" onClick={() => remove('puzzleSets', set.id)}><Trash2 size={14} /></button>
        </div>
      </div>)}
      {!collections.length && <p className="muted small">Создайте подборку, чтобы объединить задачи по мотиву или навыку.</p>}
    </section>
    <button className="secondary" onClick={() => useLab.getState().go('tactics')}>Открыть все задачи <ArrowRight size={15} /></button>
  </div>
}

// ---------------------------------------------------------------------------
// Дебюты: пробелы репертуара
// ---------------------------------------------------------------------------
function OpeningsSection({ catalog, repertoireIds }: { catalog: Opening[]; repertoireIds: Set<string> }) {
  const { games, go } = useLab()
  const gaps = useMemo(() => openingGaps(games, catalog, repertoireIds), [games, catalog, repertoireIds])
  return <div className="stack">
    <section className="panel stack">
      <h2><BookOpen size={18} /> Пробелы в дебютной подготовке</h2>
      <p className="muted small">По вашим партиям: где вы отклонялись от теории раньше конца линии.</p>
      {gaps.length
        ? gaps.slice(0, 30).map(gap => <div className="error-row panel" key={gap.openingId}>
          <div className="stack"><strong>{gap.name}</strong>
            <small className="muted">{gap.eco} · отход на полуходе {gap.divergedAt} из {gap.lineLength}{gap.inRepertoire ? ' · в репертуаре' : ''}</small>
            <p className="small">Стоит изучить: {variation('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', gap.expected.slice(0, 6)).join(' ')}</p></div>
          <span className="tag">{gap.games.length} партий</span>
        </div>)
        : <Empty>Сыграйте партии из начальной позиции, чтобы найти пробелы в подготовке.</Empty>}
    </section>
    <button className="secondary" onClick={() => go('openings')}>Открыть библиотеку дебютов <ArrowRight size={15} /></button>
  </div>
}

// ---------------------------------------------------------------------------
// Эндшпили
// ---------------------------------------------------------------------------
function EndgamesSection() {
  const { endgames, go } = useLab()
  const success = new Set(endgames.filter(r => r.success).map(r => r.lesson))
  return <div className="stack">
    <section className="panel stack">
      <h2><Flag size={18} /> Эндшпильные упражнения</h2>
      <p className="muted small">{success.size} из {endgameLessons.length} заданий пройдено.</p>
      {endgameLessons.map(lesson => <div className="record-line" key={lesson.id}>
        <span>{lesson.name}</span><strong>{success.has(lesson.id) ? '✓' : '—'}</strong></div>)}
    </section>
    <button className="secondary" onClick={() => go('endgames')}>Тренироваться <ArrowRight size={15} /></button>
  </div>
}

// ---------------------------------------------------------------------------
// Практика: решение упражнений из собственных партий + интервальное повторение
// ---------------------------------------------------------------------------
function PracticeSection({ errors, playFrom }: { errors: ClassifiedError[]; playFrom: (fen: string) => void }) {
  const { exercises, srs, put } = useLab()
  const [queue, setQueue] = useState<string[]>([])
  const due = dueCards(srs)
  const cardsByRef = new Map(srs.map(card => [card.refId, card]))
  const all = useMemo(() => [...exercises].sort((a, b) => b.created - a.created), [exercises])
  const [active, setActive] = useState<string>()

  function complete(exercise: Exercise, grade: { success: boolean; hinted: boolean; attempts: number; seconds: number; tried: string[] }) {
    const card = cardsByRef.get(exercise.id)
    const next = scheduleReview(card?.state ?? null, card?.lastReview ?? 0, grade)
    put('srs', {
      id: card?.id ?? crypto.randomUUID(), kind: exercise.kind, refId: exercise.id, label: exercise.source.label,
      fen: exercise.fen, state: next.state, due: next.due, lastReview: Date.now(),
      reps: (card?.reps ?? 0) + 1, lapses: (card?.lapses ?? 0) + (grade.success ? 0 : 1),
    })
    put('exercises', recordAttempt(exercise, { at: Date.now(), success: grade.success, hinted: grade.hinted, attempts: grade.attempts, seconds: grade.seconds, tried: grade.tried }))
    setActive(undefined)
    setQueue(q => q.slice(1))
  }

  function startError(error: ClassifiedError) {
    const game = useLab.getState().games.find(g => g.id === error.gameId)
    const exercise = exerciseFromError(game, error)
    put('exercises', exercise)
    setActive(exercise.id)
  }

  if (active) {
    const exercise = exercises.find(e => e.id === active)
    if (exercise) return <ExerciseSolver key={exercise.id} exercise={exercise} onDone={grade => complete(exercise, grade)} onExit={() => setActive(undefined)} playFrom={playFrom} />
  }

  return <div className="stack">
    <div className="row wrap">
      <button className="primary" disabled={!due.length} onClick={() => setQueue(due.map(card => card.refId).filter(id => exercises.some(e => e.id === id)))}><Play size={16} /> Повторить {due.length} карточек</button>
      <button className="secondary" onClick={() => setQueue(all.map(e => e.id))}>Все упражнения</button>
    </div>
    {queue.length > 0
      ? (() => {
          const exercise = exercises.find(e => e.id === queue[0])
          return exercise
            ? <ExerciseSolver key={exercise.id} exercise={exercise} onDone={grade => complete(exercise, grade)} onExit={() => setQueue(q => q.slice(1))} playFrom={playFrom} />
            : null
        })()
      : <div className="stack">
        {all.length
          ? <div className="error-list">{all.map(ex => <button className="record-link" key={ex.id} onClick={() => setActive(ex.id)}>
            <span>{ex.source.label} · {ERROR_CATEGORIES.find(c => c.id === ex.category)?.name ?? ex.category}</span>
            <small>{ex.attempts.length} попыток{cardsByRef.has(ex.id) ? ' · в расписании' : ''}</small><ChevronRight size={15} /></button>)}</div>
          : <Empty>Создайте упражнения из ошибок в разделе «Мои ошибки», затем решайте их здесь.</Empty>}
        {!all.length && errors.length > 0 && <section className="panel stack">
          <h2><AlertTriangle size={18} /> Создать из последних ошибок</h2>
          {errors.slice(0, 5).map(error => <div className="error-row" key={error.gameId + ':' + error.ply}>
            <span className="small">{error.san} · {error.label} · −{error.loss} сп.</span>
            <button className="secondary" onClick={() => startError(error)}><Plus size={15} /> Упражнение</button>
          </div>)}
        </section>}
      </div>}
  </div>
}

function ExerciseSolver({ exercise, onDone, onExit, playFrom }: {
  exercise: Exercise
  onDone: (grade: { success: boolean; hinted: boolean; attempts: number; seconds: number; tried: string[] }) => void
  onExit: () => void
  playFrom: (fen: string) => void
}) {
  const [status, setStatus] = useState<'active' | 'solved' | 'revealed'>('active')
  const [tried, setTried] = useState<string[]>([])
  const [hint, setHint] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [started] = useState(Date.now())
  const [flip, turn] = useFlip(exercise.color === 'b')
  const stockfish = useLab(state => state.engines[0])
  const board = useMemo(() => replay(exercise.fen, status === 'solved' ? exercise.moves.slice(0, 1) : []), [exercise, status])
  const bestSan = useMemo(() => variation(exercise.fen, [exercise.moves[0]])[0], [exercise])

  async function evaluateLoss(uci: string): Promise<number | null> {
    try {
      const result = await engineSearch('coach-tool', { fen: exercise.fen, moves: [], depth: 14, timeMs: 600, multiPv: 4 })
      const best = result.lines[0]
      const mine = result.lines.find(line => line.pv[0] === uci)
      if (best && mine && best.mate == null && mine.mate == null) return Math.max(0, score(best) - score(mine))
      return null
    } catch { return null }
  }

  function playMove(uci: string): boolean {
    if (status !== 'active' || busy) return false
    const direct = checkExerciseMove(exercise, uci)
    if (direct === true) {
      setStatus('solved')
      setNote('Верно! Ход совпадает с решением.')
      return true
    }
    if (!stockfish) {
      setTried(list => [...list, uci])
      setNote('Этот ход не совпадает с решением. Попробуйте ещё раз.')
      return false
    }
    setBusy(true)
    void Promise.resolve(checkExerciseMove(exercise, uci, evaluateLoss)).then(accepted => {
      setBusy(false)
      if (accepted) {
        setStatus('solved')
        setNote('Верно! Равноценное сильное продолжение.')
      } else {
        setTried(list => [...list, uci])
        setNote('Этот ход слабее решения. Попробуйте ещё раз или покажите решение.')
      }
    })
    return false
  }

  function reveal() {
    setHint(true)
    setStatus('revealed')
    setNote('')
  }
  function report(success: boolean) {
    onDone({ success, hinted: hint, attempts: tried.length + 1, seconds: Math.max(1, Math.round((Date.now() - started) / 1000)), tried })
  }

  return <div className="workspace practice-workspace">
    <div className="board-column">
      <div className="player-line"><span className="section-icon cyan"><Target size={16} /></span>
        <div><strong>Найдите лучший ход</strong><small>{exercise.source.label}</small></div></div>
      <Board fen={board.fen()} flip={flip} canMove={status === 'active' && !busy} playMove={playMove}
        arrows={hint || status !== 'active' ? [{ startSquare: exercise.moves[0].slice(0, 2), endSquare: exercise.moves[0].slice(2, 4), color: '#9fd651' }] : []} />
      <BoardNav current={status === 'solved' ? 1 : 0} last={1} navigate={n => { if (n === 0) setStatus('active'); else if (status !== 'active') setStatus('solved') }} flip={turn} />
    </div>
    <SplitGrip />
    <div className="panel stack practice-console">
      <h2>Упражнение</h2>
      <p className="muted small">{exercise.explanation}</p>
      <CoachButton context={{ scope: 'exercise:' + exercise.id, label: 'Упражнение · ' + exercise.source.label, start: exercise.fen, moves: [],
        training: { label: exercise.explanation, hidden: status === 'active', solution: exercise.moves } }} text={status === 'active' ? 'Подсказка ИИ-тренера' : 'Обсудить с ИИ'} />
      {status === 'solved' && <div className="positive row exercise-feedback"><Check size={18} /> Решено</div>}
      {note && <p className="muted exercise-feedback">{note}</p>}
      {status !== 'active' && <div className="subsection stack"><h3>Решение · {bestSan}</h3><p className="small">{exercise.explanation}</p></div>}
      <div className="row wrap">
        {status === 'active' && <button className="secondary" onClick={reveal}><Lightbulb size={16} /> Показать решение</button>}
        {status === 'solved' && <button className="primary" onClick={() => report(true)}><Check size={16} /> Далее</button>}
        {status === 'revealed' && <>
          <button className="primary" onClick={() => report(true)}>Я знал(а) решение</button>
          <button className="secondary" onClick={() => report(false)}>Записать как ошибку</button>
        </>}
        <button className="secondary" onClick={onExit}><ArrowRight size={16} /> Пропустить</button>
      </div>
      <button className="text-button" onClick={() => analyse(exercise.fen, [], 0)}>Открыть в анализе <ChevronRight size={15} /></button>
      <button className="text-button" onClick={() => playFrom(exercise.fen)}>Играть из позиции <ChevronRight size={15} /></button>
    </div>
  </div>
}

// ---------------------------------------------------------------------------
// Прогресс
// ---------------------------------------------------------------------------
function ProgressSection({ skills, errors }: { skills: SkillProfile[]; errors: ClassifiedError[] }) {
  const summary = skillsSummary(skills)
  const breakdown = errorBreakdown(errors)
  return <div className="dashboard-bottom">
    <section className="panel stack">
      <h2><TrendingUp size={18} /> Динамика навыков</h2>
      {summary.rated.length
        ? summary.rated.map(skill => <div className="record-line" key={skill.id}>
          <span>{skill.name}</span><strong>{Math.round(skill.score!)}{skill.delta != null ? ` (${skill.delta >= 0 ? '+' : ''}${Math.round(skill.delta)})` : ''}</strong></div>)
        : <Empty>Нет оценок навыков.</Empty>}
    </section>
    <section className="panel stack">
      <h2><AlertTriangle size={18} /> Ошибки по категориям</h2>
      {breakdown.total
        ? [...breakdown.byCategory].sort((a, b) => b[1].count - a[1].count).map(([id, row]) =>
          <div className="record-line" key={id}><span>{ERROR_CATEGORIES.find(c => c.id === id)?.name ?? id}</span><strong>{row.count}</strong></div>)
        : <Empty>Нет классифицированных ошибок.</Empty>}
    </section>
    <section className="panel stack">
      <h2><Flag size={18} /> По фазам</h2>
      <div className="record-line"><span>Дебют</span><strong>{breakdown.byPhase.opening}</strong></div>
      <div className="record-line"><span>Миттельшпиль</span><strong>{breakdown.byPhase.middle}</strong></div>
      <div className="record-line"><span>Эндшпиль</span><strong>{breakdown.byPhase.end}</strong></div>
    </section>
  </div>
}

import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Area, AreaChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Activity, ArrowRight, BookOpen, ChevronRight, Clock3, Crosshair, Download, GitBranch, GitCompare, ScanSearch, Search, Star, Trash2, Upload } from 'lucide-react'
import { START, replay, sideName, variation } from '../core/chess'
import { formatClock, gamePgn } from '../core/game'
import { analyse, exportFile, getEngine, useLab } from '../core/store'
import { average, gameStats, identifyOpening, openingIndex, openingName, seriesRating } from '../core/study'
import type { Game, MoveReview } from '../core/types'
import { Board, BoardNav, Dialog, Empty, Field, IconButton, PageHeader, useCorpus, useFlip } from '../ui/common'
import { forkGame } from '../core/workbench'
import { CoachButton, gameContext } from './AiCoach'

function outcome(game: Game) {
  if (!game.outcome) return 'Не завершена'
  if (game.imported || game.mode === 'manual' || game.mode === 'engines') return game.outcome.winner ? 'Победа · ' + sideName(game.outcome.winner) : 'Ничья'
  if (!game.outcome.winner) return game.outcome.reason === 'Партия прервана' ? 'Прервана' : 'Ничья'
  return game.outcome.winner === game.config.player ? 'Победа' : 'Поражение'
}
const gameName = (g: Game) => g.title || (g.imported ? [g.headers?.White, g.headers?.Black].filter(Boolean).join(' — ') || 'Импортированная партия' :
  g.mode === 'manual' ? 'Ручная партия' : g.config.engineName ?? getEngine(g.config.engine)?.name ?? g.config.engine)

export function HistoryPage() {
  const { games, remove, put, notify, go, runGame } = useLab()
  const { data } = useCorpus('openings')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('all')
  const [sort, setSort] = useState('new')
  const [page, setPage] = useState(0)
  const [detail, setDetail] = useState('')
  const [editing, setEditing] = useState(false)
  const [cursor, setCursor] = useState<number>()
  const [grouped, group] = useState(true)
  const [flip, turn] = useFlip()
  const [confirm, setConfirm] = useState('')
  const [menu, setMenu] = useState<{ game: Game; x: number; y: number }>()
  useEffect(() => {
    if (!menu) return
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenu(undefined) }
    window.addEventListener('keydown', escape)
    document.querySelector<HTMLButtonElement>('.archive-menu button')?.focus()
    return () => window.removeEventListener('keydown', escape)
  }, [menu])
  const [notes, setNotes] = useState('')
  const [tags, setTags] = useState('')
  const openings = useMemo(() => openingIndex(data), [data])
  const rows = useMemo(() => games.filter(game => {
    if (filter === 'favorite' && !game.favorite || filter === 'open' && (game.outcome || game.imported) ||
      filter === 'imported' && !game.imported || filter === 'complete' && !game.outcome) return false
    const query = search.trim().toLowerCase()
    if (!query) return true
    const opening = identifyOpening(game, openings)
    return [gameName(game), game.notes, game.tags.join(' '), outcome(game), opening && openingName(opening), opening?.eco]
      .join(' ').toLowerCase().includes(query)
  }).sort((a, b) => sort === 'old' ? a.created - b.created : sort === 'length' ? b.plies.length - a.plies.length : b.updated - a.updated),
  [games, search, filter, openings, sort])
  const tree = useMemo(() => {
    if (!grouped) return rows.map(game => ({ game, depth: 0 }))
    const visible = new Set(rows.map(game => game.id))
    const children = new Map<string, Game[]>()
    for (const game of rows) {
      if (!game.parent || !visible.has(game.parent.id)) continue
      const siblings = children.get(game.parent.id) ?? []
      siblings.push(game)
      children.set(game.parent.id, siblings)
    }
    const seen = new Set<string>()
    const result: { game: Game; depth: number }[] = []
    function append(game: Game, depth: number) {
      if (seen.has(game.id)) return
      seen.add(game.id)
      result.push({ game, depth })
      for (const child of children.get(game.id) ?? []) append(child, depth + 1)
    }
    rows.filter(game => !game.parent || !visible.has(game.parent.id)).forEach(game => append(game, 0))
    rows.forEach(game => append(game, 0))
    return result
  }, [rows, grouped])
  const current = Math.min(page, Math.max(0, Math.ceil(tree.length / 28) - 1))
  const record = rows.find(g => g.id === detail) ?? tree[current * 28]?.game
  const at = Math.min(cursor ?? record?.plies.length ?? 0, record?.plies.length ?? 0)
  const line = useMemo(() => record?.plies.map(p => p.uci) ?? [], [record?.plies])
  const preview = useMemo(() => record ? replay(record.fen, line.slice(0, at)) : null, [record?.fen, line, at])
  const relative = record && (games.find(g => g.id === record.parent?.id) ?? games.find(g => g.parent?.id === record.id))
  const openNotes = (game: Game) => { setDetail(game.id); setNotes(game.notes); setTags(game.tags.join(', ')); setEditing(true) }
  return <><PageHeader title="История партий" subtitle={games.length + ' записей в локальном архиве'}>
    <button className="secondary" onClick={() => go('import')}><Upload size={16} /> Импорт PGN</button>
    <button className="secondary" disabled={!games.length} onClick={() => exportFile('chess-lab-archive.pgn', games.map(gamePgn).join('\n\n'))}><Download size={16} /> Экспорт архива</button>
  </PageHeader>
    <div className="filter-bar">
      <Field label="Поиск"><div className="search"><Search size={16} /><input value={search} onChange={e => { setSearch(e.target.value); setPage(0) }} placeholder="Соперник, ECO, заметка или тег" /></div></Field>
      <Field label="Партии"><select value={filter} onChange={e => { setFilter(e.target.value); setPage(0) }}>
        <option value="all">Все записи</option><option value="favorite">Избранные</option><option value="open">Незавершённые</option><option value="complete">Завершённые</option><option value="imported">Импортированные</option></select></Field>
      <Field label="Сортировка"><select value={sort} onChange={e => { setSort(e.target.value); setPage(0) }}>
        <option value="new">Последнее изменение</option><option value="old">Старые первыми</option><option value="length">По длине партии</option></select></Field>
      <button className={'secondary ' + (grouped ? 'selected' : '')} aria-pressed={grouped} onClick={() => group(value => !value)}><GitBranch size={16} /> Группировать ветки</button>
    </div>
    <div className="history-desk">
    <section className="panel stack history-library">
      {!rows.length && <div className="archive-empty"><BookOpen size={38} /><Empty>{games.length ? 'Записей по этому фильтру нет.' : 'Архив заполнится после первой партии. Можно импортировать PGN.'}</Empty></div>}
      {tree.slice(current * 28, (current + 1) * 28).map(({ game, depth }) => {
        const debut = identifyOpening(game, openings)
        return <div className={'history-row ' + (record?.id === game.id ? 'selected' : '')} style={{ marginLeft: Math.min(6, depth) * 11 }} key={game.id} onContextMenu={event => {
          event.preventDefault()
          setMenu({ game, x: Math.max(8, Math.min(event.clientX, innerWidth - 212)), y: Math.max(8, Math.min(event.clientY, innerHeight - 139)) })
        }}>
          <IconButton title={game.favorite ? 'Убрать из избранного' : 'В избранное'} action={() => put('games', { ...game, favorite: !game.favorite })}>
            <Star size={17} fill={game.favorite ? 'currentColor' : 'none'} /></IconButton>
          <button className="history-record" aria-pressed={record?.id === game.id} onClick={() => { setDetail(game.id); setCursor(undefined) }}>
            <span className="history-title"><strong>{gameName(game)}</strong><small>{debut ? debut.eco + ' · ' + openingName(debut) : game.config.minutes ? game.config.minutes + ' + ' + game.config.increment : 'Без времени'}</small></span>
            {game.parent && <small className="row" title={'Ответвление с полухода ' + game.parent.ply}><GitBranch size={13} /> {game.parent.ply}</small>}
            <span className={'tag ' + (outcome(game) === 'Победа' ? 'positive' : outcome(game) === 'Поражение' ? 'danger' : '')}>{outcome(game)}</span><ChevronRight size={16} />
          </button></div>
      })}
      {rows.length > 28 && <div className="board-nav"><button className="text-button" disabled={!current} onClick={() => setPage(current - 1)}>Назад</button>
        <span className="mono muted">{current + 1} / {Math.ceil(rows.length / 28)}</span>
        <button className="text-button" disabled={(current + 1) * 28 >= rows.length} onClick={() => setPage(current + 1)}>Далее</button></div>}
    </section>
    {record && preview && <section className="panel stack history-preview">
      <div className="row between"><h2>{gameName(record)}</h2><small className="muted">{new Date(record.created).toLocaleDateString()}</small></div>
      <Board fen={preview.fen()} last={line[at - 1]} flip={flip} />
      <BoardNav current={at} last={line.length} navigate={setCursor} flip={turn} />
      <div className="row wrap">
        <button className="primary" onClick={() => analyse(record.fen, line, at, record.id)}><Activity size={16} /> Анализ</button>
        <button className="secondary" onClick={() => useLab.getState().openReview(record.id)}><ScanSearch size={16} /> Разбор партии</button>
        <CoachButton context={gameContext(record, at)} text="Разбор с ИИ" prompt="Разбери партию: итог и ключевые моменты." />
        <button className="secondary" disabled={preview.isGameOver()} onClick={() => runGame(!record.imported && !record.outcome && at === line.length ?
          record : forkGame(record, at, 'Продолжение · ' + gameName(record)))}>Продолжить из позиции</button>
        {relative && <button className="secondary" onClick={() => { useLab.setState({ comparison: [relative.id, record.id] }); go('compare') }}><GitCompare size={16} /> Сравнить ветки</button>}
        <button className="text-button" onClick={() => openNotes(record)}>Заметки и PGN</button>
      </div>
    </section>}
    </div>
    {menu && createPortal(<>
      <div className="archive-menu-dismiss" onClick={() => setMenu(undefined)} onContextMenu={event => { event.preventDefault(); setMenu(undefined) }} />
      <div className="archive-menu panel" aria-label="Действия с партией" style={{ left: menu.x, top: menu.y }}>
        <button onClick={() => { analyse(menu.game.fen, menu.game.plies.map(p => p.uci), undefined, menu.game.id); setMenu(undefined) }}><Activity size={16} /> Анализ</button>
        <button onClick={() => { put('games', { ...menu.game, favorite: !menu.game.favorite }); setMenu(undefined) }}><Star size={16} /> {menu.game.favorite ? 'Убрать из избранного' : 'В избранное'}</button>
        <button onClick={() => { exportFile('chess-lab-' + menu.game.id.slice(0, 8) + '.pgn', gamePgn(menu.game)); setMenu(undefined) }}><Download size={16} /> Скачать PGN</button>
      </div>
    </>, document.querySelector('.app') ?? document.body)}
    {record && editing && <Dialog title={gameName(record)} close={() => setEditing(false)}><div className="modal-body stack">
      <div className="row wrap"><span className="tag">{outcome(record)}</span><span className="tag">{record.plies.length} полуходов</span>{record.elapsed > 0 && <span className="tag mono">{formatClock(record.elapsed)}</span>}</div>
      <Field label="Теги через запятую"><input value={tags} onChange={e => setTags(e.target.value)} /></Field>
      <Field label="Заметки"><textarea rows={4} value={notes} onChange={e => setNotes(e.target.value)} /></Field>
      <button className="secondary" onClick={() => { put('games', { ...record, notes, tags: [...new Set(tags.split(',').map(t => t.trim()).filter(Boolean))] }); notify('Заметки сохранены') }}>Сохранить заметки</button>
      <div className="row wrap"><button className="primary" onClick={() => analyse(record.fen, record.plies.map(p => p.uci), 0, record.id)}>Воспроизвести</button>
        <button className="secondary" onClick={() => analyse(record.fen, record.plies.map(p => p.uci), undefined, record.id)}>Анализ</button>
        {!record.imported && !record.outcome && <button className="secondary" onClick={() => useLab.getState().runGame(record)}>Продолжить</button>}
        <button className="text-button" onClick={() => exportFile('chess-lab-' + record.id.slice(0, 8) + '.pgn', gamePgn(record))}><Download size={15} /> PGN</button>
        <button className="danger text-button" onClick={() => { setConfirm(record.id); setEditing(false) }}><Trash2 size={15} /> Удалить</button></div>
    </div></Dialog>}
    {confirm && <Dialog title="Удалить партию?" close={() => setConfirm('')}><div className="modal-body stack">
      <p className="muted">Запись партии и сохранённый анализ будут удалены из архива.</p>
      <div className="row"><button className="secondary" onClick={() => setConfirm('')}>Отмена</button>
        <button className="secondary danger" onClick={() => { remove('games', confirm); remove('reviews', confirm); if (useLab.getState().active === confirm) useLab.setState({ active: null }); setConfirm('') }}>Удалить</button></div>
    </div></Dialog>}
  </>
}

export function StatsPage() {
  const { games, reviews, attempts, openings, endgames } = useLab()
  const motion = useLab(state => state.settings[0].look.motion)
  const [days, setDays] = useState(0)
  const { data } = useCorpus('openings')
  const index = useMemo(() => openingIndex(data), [data])
  const since = days ? Date.now() - days * 86_400_000 : 0
  const stats = gameStats(games, reviews, since)
  const all = gameStats(games, reviews)
  const attemptsHere = attempts.filter(attempt => attempt.at >= since)
  type Results = { total: number; wins: number; draws: number; losses: number }
  const bookCounts = new Map<string, Results>()
  const levelCounts = new Map<string, Results>()
  function addResult(buckets: Map<string, Results>, key: string, game: Game) {
    const result = buckets.get(key) ?? { total: 0, wins: 0, draws: 0, losses: 0 }
    result.total++
    if (!game.outcome?.winner) result.draws++
    else if (game.outcome.winner === game.config.player) result.wins++
    else result.losses++
    buckets.set(key, result)
  }
  for (const game of stats.games) {
    const opening = identifyOpening(game, index)
    const key = opening ? opening.eco + ' · ' + openingName(opening).split(':')[0] : 'Без классификации'
    addResult(bookCounts, key, game)
    const level = game.config.max ? 'Максимальная сила' : Math.floor(game.config.elo / 400) * 400 + '–' + (Math.floor(game.config.elo / 400) * 400 + 399) + ' ≈ Elo'
    addResult(levelCounts, (game.config.engineName ?? getEngine(game.config.engine)?.name ?? game.config.engine) + ' · ' + level, game)
  }
  const curve = all.curve.filter(row => row.at >= since)
  function report() {
    exportFile('chess-lab-statistics.json', JSON.stringify({ days, wins: stats.wins, losses: stats.losses, draws: stats.draws,
      accuracy: stats.accuracy, curve, openings: Object.fromEntries(bookCounts), opponents: Object.fromEntries(levelCounts),
      attempts: attemptsHere.length, solved: attemptsHere.filter(a => a.success).length,
      gameCount: stats.games.length, interventionCount: stats.interventions.length, meanDurationMs: stats.meanDuration }, null, 2), 'application/json')
  }
  return <><PageHeader title="Статистика" subtitle="Результаты локальных партий и тренировок">
    <button className="secondary" onClick={report}><Download size={15} /> Экспорт отчёта</button>
  </PageHeader>
    <div className="segmented below-small">{[[0, 'Всё время'], [7, '7 дней'], [30, '30 дней'], [90, '90 дней']].map(([value, name]) =>
      <button key={name} className={days === value ? 'selected' : ''} onClick={() => setDays(Number(value))}>{name}</button>)}</div>
    <div className="stats-overview"><div className="rating-medallion" aria-label="Локальный рейтинг"><strong>{all.rated ? all.rating : '—'}</strong><small>Локальный рейтинг</small></div><div className="stats-metrics">{[
      ['Партий против движка', stats.games.length], ['Победы / поражения / ничьи', stats.wins + ' / ' + stats.losses + ' / ' + stats.draws],
      ['Средняя точность', stats.accuracy == null ? '—' : stats.accuracy.toFixed(1) + '%'],
    ].map(([title, value]) => <div className="metric" key={title}><small>{title}</small><strong>{value}</strong></div>)}</div></div>
    <section className="panel stack below stats-chart"><h2><Activity size={18} /> Динамика</h2>
      {curve.length ? <div className="chart"><ResponsiveContainer><AreaChart data={curve}>
        <CartesianGrid stroke="var(--line)" vertical={false} /><XAxis dataKey="number" stroke="var(--muted)" />
        <YAxis yAxisId="elo" stroke="var(--muted)" domain={['dataMin - 20', 'dataMax + 20']} />
        <YAxis yAxisId="accuracy" orientation="right" domain={[0, 100]} stroke="var(--muted)" />
        <Tooltip contentStyle={{ background: 'var(--panel-bg)', borderColor: 'var(--line)' }} /><Legend />
        {all.rated && <Area yAxisId="elo" name="Локальный рейтинг" dataKey="rating" stroke="var(--accent)" fill="#c6f47d1f" isAnimationActive={motion > 0} animationDuration={450 * motion / 100} />}
        <Area yAxisId="accuracy" name="Точность, %" dataKey="accuracy" stroke="var(--cyan)" fill="#68d1ac1c" isAnimationActive={motion > 0} animationDuration={450 * motion / 100} />
      </AreaChart></ResponsiveContainer></div> : <Empty>Динамика появится после завершённых партий.</Empty>}
      <p className="muted small">Начальная отметка локального рейтинга — 1200. Он учитывает завершённые стандартные партии против соперников с оценённым Elo. Точность — средняя величина 100 × exp(−потеря оценки / 260).</p>
    </section>
    <div className="dashboard-bottom">
      <section className="panel stack"><h2>Партии и время</h2>
        <div className="record-line"><span>Белыми</span><strong>{stats.byColor('w').length}</strong></div>
        <div className="record-line"><span>Чёрными</span><strong>{stats.byColor('b').length}</strong></div>
        <div className="record-line"><span>Партии с отменой или ручным вмешательством</span><strong>{stats.interventions.length}</strong></div>
        <div className="record-line"><span>Средняя длительность</span><strong>{stats.meanDuration === undefined ? '—' : formatClock(stats.meanDuration)}</strong></div>
        <div className="record-line"><span>Ошибки на 100 проанализированных ходов</span><strong>{stats.reviewed.length ? Math.round(stats.reviewed.filter(m => m.loss >= 100).length / stats.reviewed.length * 100) : '—'}</strong></div>
      </section>
      <section className="panel stack"><h2>Тренировки</h2>
        <div className="record-line"><span>Задачи · решено / попыток</span><strong>{attemptsHere.filter(row => row.success).length} / {attemptsHere.length}</strong></div>
        <div className="record-line"><span>Локальный рейтинг задач</span><strong>{attempts.length ? seriesRating(attempts) : '—'}</strong></div>
        <div className="record-line"><span>Дебюты успешно повторены</span><strong>{openings.reduce((sum, row) => sum + row.successes, 0)}</strong></div>
        <div className="record-line"><span>Завершено эндшпильных заданий</span><strong>{endgames.filter(row => row.success && row.at >= since).length}</strong></div>
      </section>
      <section className="panel stack"><h2><BookOpen size={17} /> Дебюты</h2>
        {bookCounts.size > 0 && <small className="muted">Партий · победы / ничьи / поражения</small>}
        {[...bookCounts].sort((a, b) => b[1].total - a[1].total).slice(0, 12).map(([name, count]) => <div className="record-line" key={name}><span>{name}</span><strong>{count.total} · {count.wins} / {count.draws} / {count.losses}</strong></div>)}
        {!bookCounts.size && <Empty>Завершите партию против движка, чтобы сравнивать дебюты.</Empty>}</section>
      <section className="panel stack"><h2>Уровни соперников</h2>
        {levelCounts.size > 0 && <small className="muted">Партий · победы / ничьи / поражения</small>}
        {[...levelCounts].map(([name, count]) => <div className="record-line" key={name}><span>{name}</span><strong>{count.total} · {count.wins} / {count.draws} / {count.losses}</strong></div>)}
        {!levelCounts.size && <Empty>Результаты появятся после завершённых партий против движка.</Empty>}</section>
    </div>
  </>
}

const phaseLabels = { opening: 'Дебют', middle: 'Миттельшпиль', end: 'Эндшпиль' }

export function CoachPage() {
  const { games, reviews, attempts, go } = useLab()
  const [exercise, setExercise] = useState<MoveReview | undefined>(() => useLab.getState().coachExercise)
  useEffect(() => { useLab.setState({ coachExercise: undefined }) }, [])
  const [reply, setReply] = useState('')
  const [flip, turn] = useFlip()
  const prepared = reviews.flatMap(review => {
    const game = games.find(g => g.id === review.id)
    return game && !game.imported && game.mode !== 'manual' && game.mode !== 'engines' ?
      review.moves.filter(m => m.color === game.config.player && game.plies[m.ply - 1]?.source !== 'override') : []
  })
  const errors = prepared.filter(m => m.loss >= 100).sort((a, b) => b.loss - a.loss)
  const phases = (['opening', 'middle', 'end'] as const).map(phase => {
    const moves = prepared.filter(row => row.phase === phase)
    return { phase, count: moves.length, accuracy: average(moves.map(m => m.accuracy)), errors: moves.filter(m => m.loss >= 100).length }
  }).sort((a, b) => (b.count ? b.errors / b.count : 0) - (a.count ? a.errors / a.count : 0))
  const timing = games.filter(g => !g.imported && g.config.minutes && g.outcome)
    .flatMap(g => g.plies.filter((_, i) => (i % 2 === 0 ? g.fen.split(' ')[1] : g.fen.split(' ')[1] === 'w' ? 'b' : 'w') === g.config.player))
  const last = [...games].sort((a, b) => b.updated - a.updated).find(game => !game.imported && game.plies.length && !reviews.some(r => r.id === game.id))
  const mean = average(timing.map(ply => ply.spent))
  const weakest = phases.find(p => p.errors > 0)
  const missedMates = prepared.filter(row => row.missedMate).length
  const materialRisks = prepared.filter(row => row.materialRisk).length
  const tacticalTheme = missedMates > materialRisks ? 'mateIn2' : materialRisks ? 'hangingPiece' : 'mixed'
  const strongest = [...phases].filter(p => p.count).sort((a, b) => (b.accuracy ?? 0) - (a.accuracy ?? 0))[0]
  const opened = exercise && reply === exercise.best ? replay(exercise.fen, [reply]).fen() : exercise?.fen
  return <><PageHeader title="Персональный тренер" subtitle="Тренировки по решениям из ваших разобранных партий">
    {last && <button className="primary" onClick={() => analyse(last.fen || START, last.plies.map(p => p.uci), undefined, last.id)}>Разобрать последнюю партию <ArrowRight size={16} /></button>}
  </PageHeader>
    <div className="dashboard-bottom coach-top">
      <section className="panel stack"><h2><Activity size={18} /> По фазам игры</h2>
        {phases.map(p => <div className="record-line" key={p.phase}><span>{phaseLabels[p.phase]}</span>
          <small>{p.count ? p.errors + ' ошибок / ' + p.count + ' ходов' : 'Нет данных'}</small></div>)}
        {strongest && <p className="positive small">Наивысшая средняя точность: {phaseLabels[strongest.phase].toLowerCase()} · {strongest.accuracy?.toFixed(1)}%</p>}
        {prepared.length > 0 && <div className="record-line"><span>Упущенный форсированный мат / риск потери фигуры</span><strong>{missedMates} / {materialRisks}</strong></div>}
      </section>
      <section className="panel stack"><h2><Crosshair size={18} /> Рекомендация</h2>
        {weakest ? <><p className="muted">Больше всего ошибок на ход в фазе «{phaseLabels[weakest.phase].toLowerCase()}». Попробуйте заново сыграть первую позицию из этой фазы.</p>
          <button className="secondary" onClick={() => { setExercise(errors.find(m => m.phase === weakest.phase)); setReply('') }}>Повторить позицию</button></>
          : <Empty>Сделайте полный разбор своей партии, чтобы тренер получил оценки ходов.</Empty>}
        <button className="text-button" onClick={() => go(weakest?.phase === 'end' ? 'endgames' : weakest?.phase === 'opening' ? 'openings' : 'tactics')}>
          {weakest?.phase === 'end' ? 'Эндшпильные упражнения' : weakest?.phase === 'opening' ? 'Дебютная практика' : 'Тактические упражнения'} <ChevronRight size={16} /></button>
        {tacticalTheme !== 'mixed' && <button className="text-button" onClick={() => {
          useLab.setState({ puzzleTheme: tacticalTheme, puzzleId: undefined })
          go('tactics')
        }}>{tacticalTheme === 'mateIn2' ? 'Тренировать матовые комбинации' : 'Тренировать взятие висячих фигур'} <ChevronRight size={16} /></button>}
        <small className="muted row"><Clock3 size={14} /> {mean !== undefined ? 'Среднее время решения ' + (mean / 1000).toFixed(1) + ' с.' : 'Нет данных о времени ходов.'}{attempts.length ? ' Задач решено: ' + attempts.filter(a => a.success).length + '.' : ''}</small>
      </section>
    </div>
    {errors.length > 0 && <div className="workspace below">
      <div className="board-column">{opened ? <><Board fen={opened} flip={flip !== (exercise?.color === 'b')} canMove={reply !== exercise?.best}
        playMove={uci => { setReply(uci); return uci === exercise?.best }} />
        <div className="board-nav"><span className="muted small">{reply ? reply === exercise?.best ? 'Совпадает с рекомендацией Stockfish' : 'Попробуйте другой ход' : 'Найдите лучший ход'}</span><IconButton title="Перевернуть доску" action={turn}>⇅</IconButton></div></>
        : <Empty>Выберите одну из позиций справа.</Empty>}</div>
      <section className="panel stack"><h2>Позиции для повторения</h2>
        {errors.slice(0, 30).map((row, i) => <button key={i} className={'record-link ' + (exercise === row ? 'selected' : '')} onClick={() => { setExercise(row); setReply('') }}>
          <span>{phaseLabels[row.phase]} · {row.san}</span><small>−{row.loss} сп.</small><ChevronRight size={15} /></button>)}
        {exercise && <div className="subsection stack"><p className="muted small">{exercise.note}</p>
          <button className="text-button" onClick={() => setReply(exercise.best)}>Решение: {reply === exercise.best ? variation(exercise.fen, [exercise.best])[0] : 'показать'}</button>
          <button className="text-button" onClick={() => analyse(exercise.fen, [exercise.move], 0)}>Сравнить в лаборатории <ChevronRight size={16} /></button></div>}
      </section>
    </div>}
  </>
}

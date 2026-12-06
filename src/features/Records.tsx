import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Area, AreaChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Activity, ArrowRight, BookOpen, ChevronRight, Clock3, Crosshair, Download, Search, Star, Trash2, Upload } from 'lucide-react'
import { START, replay, sideName, variation } from '../core/chess'
import { formatClock, gamePgn, parsePgn } from '../core/game'
import { analyse, exportFile, useLab } from '../core/store'
import { average, gameStats, identifyOpening, openingIndex, openingName, seriesRating } from '../core/study'
import type { Game, MoveReview } from '../core/types'
import { Board, Dialog, Empty, Field, IconButton, PageHeader, PositionThumbnail, useCorpus, useFile, useFlip } from '../ui/common'

function outcome(game: Game) {
  if (!game.outcome) return 'Не завершена'
  if (game.imported) return game.outcome.winner ? 'Победа · ' + sideName(game.outcome.winner) : 'Ничья'
  if (!game.outcome.winner) return game.outcome.reason === 'Партия прервана' ? 'Прервана' : 'Ничья'
  return game.outcome.winner === game.config.player ? 'Победа' : 'Поражение'
}
const gameName = (g: Game) => g.imported ? [g.headers?.White, g.headers?.Black].filter(Boolean).join(' — ') || 'Импортированная партия' :
  g.config.engine === 'maia' ? 'Maia Chess' : 'Stockfish 19'

export function HistoryPage() {
  const { games, remove, put, notify } = useLab()
  const { data } = useCorpus('openings')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('all')
  const [sort, setSort] = useState('new')
  const [page, setPage] = useState(0)
  const [detail, setDetail] = useState('')
  const [confirm, setConfirm] = useState('')
  const [menu, setMenu] = useState<{ game: Game; x: number; y: number }>()
  useEffect(() => {
    if (!menu) return
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenu(undefined) }
    window.addEventListener('keydown', escape)
    document.querySelector<HTMLButtonElement>('.archive-menu button')?.focus()
    return () => window.removeEventListener('keydown', escape)
  }, [menu])
  const record = games.find(g => g.id === detail)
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
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / 28) - 1))
  const importPgn = useFile('.pgn,text/plain', text => {
    const imported = parsePgn(text)
    for (const game of imported) put('games', game)
    notify('Импортировано партий: ' + imported.length)
  })
  return <><PageHeader title="История партий" subtitle={games.length + ' записей в локальном архиве'}>
    <button className="secondary" onClick={importPgn}><Upload size={16} /> Импорт PGN</button>
    <button className="secondary" disabled={!games.length} onClick={() => exportFile('chess-lab-archive.pgn', games.map(gamePgn).join('\n\n'))}><Download size={16} /> Экспорт архива</button>
  </PageHeader>
    <div className="filter-bar">
      <Field label="Поиск"><div className="search"><Search size={16} /><input value={search} onChange={e => { setSearch(e.target.value); setPage(0) }} placeholder="Соперник, ECO, заметка или тег" /></div></Field>
      <Field label="Партии"><select value={filter} onChange={e => { setFilter(e.target.value); setPage(0) }}>
        <option value="all">Все записи</option><option value="favorite">Избранные</option><option value="open">Незавершённые</option><option value="complete">Завершённые</option><option value="imported">Импортированные</option></select></Field>
      <Field label="Сортировка"><select value={sort} onChange={e => { setSort(e.target.value); setPage(0) }}>
        <option value="new">Последнее изменение</option><option value="old">Старые первыми</option><option value="length">По длине партии</option></select></Field>
    </div>
    <section className="panel stack history-library">
      {!rows.length && <div className="archive-empty"><BookOpen size={38} /><Empty>{games.length ? 'Записей по этому фильтру нет.' : 'Архив заполнится после первой партии. Можно импортировать PGN.'}</Empty></div>}
      {rows.slice(current * 28, (current + 1) * 28).map(game => {
        const debut = identifyOpening(game, openings)
        return <div className="history-row" key={game.id} onContextMenu={event => {
          event.preventDefault()
          setMenu({ game, x: Math.max(8, Math.min(event.clientX, innerWidth - 212)), y: Math.max(8, Math.min(event.clientY, innerHeight - 139)) })
        }}>
          <IconButton title={game.favorite ? 'Убрать из избранного' : 'В избранное'} action={() => put('games', { ...game, favorite: !game.favorite })}>
            <Star size={17} fill={game.favorite ? 'currentColor' : 'none'} /></IconButton>
          <button className="history-record" onClick={() => { setDetail(game.id); setNotes(game.notes); setTags(game.tags.join(', ')) }}>
            <PositionThumbnail fen={replay(game.fen, game.plies.map(p => p.uci)).fen()} />
            <span className="history-title"><strong>{gameName(game)}</strong><small>{debut ? debut.eco + ' · ' + openingName(debut) : game.config.minutes ? game.config.minutes + ' + ' + game.config.increment : 'Без времени'}</small></span>
            <span className={'tag ' + (outcome(game) === 'Победа' ? 'positive' : outcome(game) === 'Поражение' ? 'danger' : '')}>{outcome(game)}</span><time>{new Date(game.created).toLocaleDateString()}</time><ChevronRight size={16} />
          </button></div>
      })}
      {rows.length > 28 && <div className="board-nav"><button className="text-button" disabled={!current} onClick={() => setPage(current - 1)}>Назад</button>
        <span className="mono muted">{current + 1} / {Math.ceil(rows.length / 28)}</span>
        <button className="text-button" disabled={(current + 1) * 28 >= rows.length} onClick={() => setPage(current + 1)}>Далее</button></div>}
    </section>
    {menu && createPortal(<>
      <div className="archive-menu-dismiss" onClick={() => setMenu(undefined)} onContextMenu={event => { event.preventDefault(); setMenu(undefined) }} />
      <div className="archive-menu panel" aria-label="Действия с партией" style={{ left: menu.x, top: menu.y }}>
        <button onClick={() => { analyse(menu.game.fen, menu.game.plies.map(p => p.uci), undefined, menu.game.id); setMenu(undefined) }}><Activity size={16} /> Анализ</button>
        <button onClick={() => { put('games', { ...menu.game, favorite: !menu.game.favorite }); setMenu(undefined) }}><Star size={16} /> {menu.game.favorite ? 'Убрать из избранного' : 'В избранное'}</button>
        <button onClick={() => { exportFile('chess-lab-' + menu.game.id.slice(0, 8) + '.pgn', gamePgn(menu.game)); setMenu(undefined) }}><Download size={16} /> Скачать PGN</button>
      </div>
    </>, document.querySelector('.app') ?? document.body)}
    {record && <Dialog title={gameName(record)} close={() => setDetail('')}><div className="modal-body stack">
      <div className="row wrap"><span className="tag">{outcome(record)}</span><span className="tag">{record.plies.length} полуходов</span>{record.elapsed > 0 && <span className="tag mono">{formatClock(record.elapsed)}</span>}</div>
      <Field label="Теги через запятую"><input value={tags} onChange={e => setTags(e.target.value)} /></Field>
      <Field label="Заметки"><textarea rows={4} value={notes} onChange={e => setNotes(e.target.value)} /></Field>
      <button className="secondary" onClick={() => { put('games', { ...record, notes, tags: [...new Set(tags.split(',').map(t => t.trim()).filter(Boolean))] }); notify('Заметки сохранены') }}>Сохранить заметки</button>
      <div className="row wrap"><button className="primary" onClick={() => analyse(record.fen, record.plies.map(p => p.uci), 0, record.id)}>Воспроизвести</button>
        <button className="secondary" onClick={() => analyse(record.fen, record.plies.map(p => p.uci), undefined, record.id)}>Анализ</button>
        {!record.imported && !record.outcome && <button className="secondary" onClick={() => useLab.getState().runGame(record)}>Продолжить</button>}
        <button className="text-button" onClick={() => exportFile('chess-lab-' + record.id.slice(0, 8) + '.pgn', gamePgn(record))}><Download size={15} /> PGN</button>
        <button className="danger text-button" onClick={() => { setConfirm(record.id); setDetail('') }}><Trash2 size={15} /> Удалить</button></div>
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
  const bookCounts = new Map<string, number>()
  const levelCounts = new Map<string, number>()
  for (const game of stats.games) {
    const opening = identifyOpening(game, index)
    const key = opening ? opening.eco + ' · ' + openingName(opening).split(':')[0] : 'Без классификации'
    bookCounts.set(key, (bookCounts.get(key) ?? 0) + 1)
    const level = game.config.max ? 'Максимальная сила' : Math.floor(game.config.elo / 400) * 400 + '–' + (Math.floor(game.config.elo / 400) * 400 + 399) + ' ≈ Elo'
    levelCounts.set(level, (levelCounts.get(level) ?? 0) + 1)
  }
  const curve = all.curve.filter(row => row.at >= since)
  function report() {
    exportFile('chess-lab-statistics.json', JSON.stringify({ days, wins: stats.wins, losses: stats.losses, draws: stats.draws,
      accuracy: stats.accuracy, curve, openings: Object.fromEntries(bookCounts), opponents: Object.fromEntries(levelCounts),
      attempts: attemptsHere.length, solved: attemptsHere.filter(a => a.success).length,
      gameCount: stats.games.length, meanDurationMs: stats.meanDuration }, null, 2), 'application/json')
  }
  return <><PageHeader title="Статистика" subtitle="Результаты локальных партий и тренировок">
    <button className="secondary" onClick={report}><Download size={15} /> Экспорт отчёта</button>
  </PageHeader>
    <div className="segmented below-small">{[[0, 'Всё время'], [7, '7 дней'], [30, '30 дней'], [90, '90 дней']].map(([value, name]) =>
      <button key={name} className={days === value ? 'selected' : ''} onClick={() => setDays(Number(value))}>{name}</button>)}</div>
    <div className="stats-overview"><div className="rating-medallion" aria-label="Локальный рейтинг"><strong>{all.rated ? all.rating : '—'}</strong><small>Локальный рейтинг</small></div><div className="stats-metrics">{[
      ['Завершено партий', stats.games.length], ['Победы / поражения / ничьи', stats.wins + ' / ' + stats.losses + ' / ' + stats.draws],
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
        {[...bookCounts].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([name, count]) => <div className="record-line" key={name}><span>{name}</span><strong>{count}</strong></div>)}
        {!bookCounts.size && <Empty>Недостаточно данных.</Empty>}</section>
      <section className="panel stack"><h2>Уровни соперников</h2>
        {[...levelCounts].map(([name, count]) => <div className="record-line" key={name}><span>{name}</span><strong>{count}</strong></div>)}
        {!levelCounts.size && <Empty>Недостаточно данных.</Empty>}</section>
    </div>
  </>
}

const phaseLabels = { opening: 'Дебют', middle: 'Миттельшпиль', end: 'Эндшпиль' }

export function CoachPage() {
  const { games, reviews, attempts, go } = useLab()
  const [exercise, setExercise] = useState<MoveReview>()
  const [reply, setReply] = useState('')
  const [flip, turn] = useFlip()
  const prepared = reviews.flatMap(review => {
    const game = games.find(g => g.id === review.id)
    return game && !game.imported ? review.moves.filter(m => m.color === game.config.player) : []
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

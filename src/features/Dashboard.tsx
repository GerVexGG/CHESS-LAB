import { useMemo, useState } from 'react'
import { Activity, ArrowRight, BookOpen, BrainCircuit, ChartNoAxesColumnIncreasing, ChevronRight, Crosshair, FolderClock, Play, Swords } from 'lucide-react'
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { replay, START } from '../core/chess'
import { dailyPuzzle, gameStats, openingName, themes } from '../core/study'
import { analyse, useLab } from '../core/store'
import type { Puzzle } from '../core/types'
import { AnimatedNumber, Board, Empty, en, useCorpus } from '../ui/common'
import { sound } from '../ui/sound'

function DailyBoard({ puzzle }: { puzzle: Puzzle }) {
  const [cursor, advance] = useState(1)
  const [status, mark] = useState('')
  const [started] = useState(Date.now)
  const board = useMemo(() => replay(puzzle.fen, puzzle.moves.slice(0, cursor)), [puzzle, cursor])
  const [side] = useState(board.turn())
  const [failed, setFailed] = useState(false)
  return <div className="daily-position">
    <Board fen={board.fen()} flip={side === 'b'} mini canMove={cursor < puzzle.moves.length} playMove={uci => {
      const correct = uci === puzzle.moves[cursor]
      const next = Math.min(cursor + 2, puzzle.moves.length)
      const done = correct && next === puzzle.moves.length
      if (!correct && !failed || done) {
        useLab.getState().put('attempts', { id: crypto.randomUUID(), puzzleId: puzzle.id, at: Date.now(),
          success: done, hinted: false, seconds: Math.max(1, Math.round((Date.now() - started) / 1000)),
          rating: puzzle.rating, themes: puzzle.themes })
      }
      if (!correct) { setFailed(true); mark('Другой ход'); sound('mistake'); return false }
      advance(next)
      mark(done ? 'Решено' : 'Продолжайте')
      if (done) sound('correct')
      return true
    }} />
    {status && <span role="status" className="daily-feedback">{status}</span>}
  </div>
}

export function Dashboard({ openSetup }: { openSetup: () => void }) {
  const { games, reviews, active, settings, openings, go } = useLab()
  const { language, name } = settings[0]
  const t = (ru: string, english: string) => en(language, ru, english)
  const { data: puzzles } = useCorpus('puzzles')
  const { data: book } = useCorpus('openings')
  const daily = useMemo(() => dailyPuzzle(puzzles), [puzzles])
  const game = games.find(g => g.id === active && !g.outcome)
  const stats = useMemo(() => gameStats(games, reviews), [games, reviews])
  const recent = useMemo(() => [...games].sort((a, b) => b.updated - a.updated).slice(0, 4), [games])
  const favorites = book.filter(o => openings.some(saved => saved.favorite && o.id === saved.id)).slice(0, 3)
  const weaknesses = stats.reviewed.filter(move => move.loss >= 100).length
  const launchDaily = () => { useLab.setState({ puzzleId: daily?.id, puzzleTheme: undefined }); go('tactics') }
  const tools = [
    [Swords, t('Играть', 'Play'), t('Партия против движка', 'Play an engine'), openSetup],
    [Activity, t('Анализ', 'Analysis'), t('Ходы, оценка и варианты', 'Moves, evaluation and lines'), () => go('analysis')],
    [BookOpen, t('Дебюты', 'Openings'), t('Библиотека и репертуар', 'Library and repertoire'), () => go('openings')],
    [Crosshair, t('Тактика', 'Tactics'), t('Комбинации и задачи', 'Combinations and puzzles'), () => go('tactics')],
  ] as const
  return <div className="dashboard">
    <header className="dashboard-header studio-hero">
      <div className="hero-art" aria-hidden="true" />
      <div className="hero-content">
        <p>{name && name !== 'Игрок' ? t('С возвращением, ', 'Welcome back, ') + name : t('Добро пожаловать в', 'Welcome to')}</p>
        <h1>CHESS <em>LAB</em></h1>
        <div className="hero-actions">
          <button className="primary" onClick={() => openSetup()}><Play size={16} fill="currentColor" />{t('Новая партия', 'New game')}</button>
          {game && <button className="secondary" onClick={() => go('game')}>{t('Продолжить партию', 'Resume game')}<ArrowRight size={15} /></button>}
        </div>
      </div>
    </header>
    <div className="studio-modes">{tools.map(([Icon, title, detail, action], index) => <button key={title} className={'studio-mode mode-' + index} style={{ '--order': index } as React.CSSProperties} onClick={() => action()}>
      <Icon size={24} strokeWidth={1.6} /><span><strong>{title}</strong><small>{detail}</small></span><ChevronRight size={15} />
    </button>)}</div>
    <div className="studio-overview">
      <section className="panel daily-module">
        <div className="row between"><h2><Crosshair size={17} />{t('Задача дня', 'Daily puzzle')}</h2></div>
        <div className="daily-module-body">
          {daily ? <DailyBoard puzzle={daily} key={daily.id} /> : <div className="skeleton daily-skeleton" aria-label="Загрузка задачи" />}
          <div><strong>{daily ? themes[daily.themes.find(theme => themes[theme]) ?? ''] ?? t('Тактика', 'Tactics') : 'Lichess'}</strong>
            <p className="muted small">{daily ? t('Сложность ', 'Rating ') + daily.rating : t('Локальные задачи', 'Local puzzles')}</p>
            <button className="secondary" onClick={launchDaily}>{t('Решать', 'Solve')}<ArrowRight size={14} /></button></div>
        </div>
      </section>
      <section className="panel studio-progress">
        <div className="row between"><h2><ChartNoAxesColumnIncreasing size={17} />{t('Прогресс', 'Progress')}</h2><button className="text-button" onClick={() => go('stats')}>{t('Отчёт', 'Report')}<ChevronRight size={15} /></button></div>
        {stats.rated ? <><div className="rating-strip"><strong><AnimatedNumber value={stats.rating} /></strong><small>{t('Локальный рейтинг', 'Local rating')}</small></div>
          <div className="dashboard-chart"><ResponsiveContainer><AreaChart data={stats.curve}>
            <defs><linearGradient id="progressInk" x1="0" y1="0" x2="0" y2="1"><stop stopColor="var(--accent)" stopOpacity=".25"/><stop offset="1" stopColor="var(--accent)" stopOpacity="0"/></linearGradient></defs>
            <XAxis dataKey="number" hide /><YAxis hide domain={['dataMin - 8', 'dataMax + 8']} /><Tooltip contentStyle={{ background: 'var(--panel-bg)', borderColor: 'var(--line)' }} />
            <Area dataKey="rating" name={t('Локальный рейтинг', 'Local rating')} stroke="var(--accent)" fill="url(#progressInk)" dot strokeWidth={2} isAnimationActive={settings[0].look.motion > 0} animationDuration={420} />
          </AreaChart></ResponsiveContainer></div></> :
        <div className="first-progress"><div className="metrics-row"><div><strong>{stats.games.length}</strong><small>{t('Партий', 'Games')}</small></div><div><strong>{stats.wins}</strong><small>{t('Побед', 'Wins')}</small></div></div>
          <p className="muted small">{t('Рейтинг появится после завершённой рейтинговой партии.', 'Your rating appears after a completed rated game.')}</p></div>}
      </section>
      <section className="panel studio-archive">
        <div className="row between"><h2><FolderClock size={17} />{t('Последние партии', 'Recent games')}</h2><button className="text-button" onClick={() => go('history')} aria-label={t('Архив', 'Archive')}><ArrowRight size={16} /></button></div>
        {recent.length ? recent.map(row => <button className="record-link" key={row.id} onClick={() => analyse(row.fen, row.plies.map(p => p.uci), undefined, row.id)}>
          <span>{row.headers?.Event ?? (row.config.engine === 'maia' ? 'Maia Chess' : 'Stockfish 19')}</span>
          <small>{row.plies.length} {t('полуходов', 'plies')}</small><ChevronRight size={14} /></button>)
          : <Empty>{t('Здесь появятся ваши сыгранные и импортированные партии.', 'Your played and imported games appear here.')}</Empty>}
      </section>
    </div>
    <div className="studio-secondary">
      <section className="panel stack coach-module"><div className="row between"><h2><BrainCircuit size={19} />{t('Персональная тренировка', 'Personal training')}</h2>
        <button className="text-button" onClick={() => go('coach')}>{t('К тренеру', 'Open coach')} <ArrowRight size={15} /></button></div>
        <p className="muted">{weaknesses ? t('Позиций для повторения: ', 'Positions to review: ') + weaknesses : t('Разберите партию, чтобы тренер предложил упражнения по вашим ходам.', 'Review a game to get exercises based on your moves.')}</p></section>
      <section className="panel stack"><div className="row between"><h2><BookOpen size={18} />{t('Избранные дебюты', 'Favourite openings')}</h2><button className="text-button" onClick={() => go('openings')} aria-label="Библиотека"><ArrowRight size={15} /></button></div>
        {favorites.length ? favorites.map(o => <button className="record-link" onClick={() => analyse(START, o.moves)} key={o.id}><span>{openingName(o, language === 'ru')}</span><small>{o.eco}</small></button>)
          : <p className="muted">{t('Отметьте нужные варианты звёздочкой в библиотеке.', 'Star the lines you want to keep in the library.')}</p>}</section>
    </div>
  </div>
}

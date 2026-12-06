import { ArrowDownUp, ArrowRight, BookOpen, ChevronRight, Crosshair, FolderClock, Plus, Play, TrendingUp, Zap } from 'lucide-react'
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useMemo } from 'react'
import { gameBoard } from '../core/game'
import { START } from '../core/chess'
import { dailyPuzzle, gameStats, openingName, themes } from '../core/study'
import { analyse, useLab } from '../core/store'
import { Board, Empty, IconButton, useCorpus, useFlip, en } from '../ui/common'

export function Dashboard({ openSetup }: { openSetup: () => void }) {
  const { games, reviews, active, attempts, settings, openings, go } = useLab()
  const { language, name } = settings[0]
  const t = (ru: string, english: string) => en(language, ru, english)
  const [flip, turnBoard] = useFlip()
  const { data: puzzles } = useCorpus('puzzles')
  const { data: book } = useCorpus('openings')
  const daily = useMemo(() => dailyPuzzle(puzzles), [puzzles])
  const current = games.find(g => g.id === active && !g.outcome)
  const stats = useMemo(() => gameStats(games, reviews), [games, reviews])
  const recent = [...games].sort((a, b) => b.updated - a.updated).slice(0, 4)
  const favorites = book.filter(o => openings.some(saved => saved.favorite && o.id === saved.id)).slice(0, 3)
  const weaknesses = stats.reviewed.filter(move => move.loss >= 100).sort((a, b) => b.loss - a.loss)
  const currentBoard = current ? gameBoard(current) : undefined
  const dailySolved = daily && attempts.some(record => record.puzzleId === daily.id && record.success)
  return <>
    <header className="dashboard-header">
      <div><div className="eyebrow"><span /> {t('ВАША ШАХМАТНАЯ ЛАБОРАТОРИЯ', 'YOUR CHESS LAB')}</div>
        <h1>{name && name !== 'Игрок' ? t('Привет, ', 'Hello, ') + name : t('Обзор', 'Overview')}</h1>
        <p>{t('Играйте, анализируйте и тренируйтесь в своём темпе.', 'Play, analyse and train at your own pace.')}</p></div>
      <button className="primary" onClick={() => openSetup()}><Plus size={17} /> {t('Новая партия', 'New game')}</button>
    </header>
    <div className="dashboard-layout">
      <section className="dashboard-board">
        <div className="dashboard-board-head">
          <div className="row"><span className="board-indicator" /><div><h2>{current ? t('Текущая партия', 'Current game') : t('Игровой стол', 'Playing board')}</h2>
            <small>{current ? current.config.engine === 'maia' ? 'Maia Chess' : 'Stockfish 19' : t('Начальная позиция', 'Starting position')}</small></div></div>
          <IconButton title={t('Перевернуть доску', 'Flip board')} action={turnBoard}><ArrowDownUp size={17} /></IconButton>
        </div>
        <Board fen={currentBoard?.fen() ?? START} flip={flip !== (current?.config.player === 'b')} last={current?.plies.at(-1)?.uci} />
        <div className="dashboard-board-foot"><span className="mono muted"><i /> {current ? t('ПАРТИЯ СОХРАНЕНА', 'GAME SAVED') : t('ГОТОВО К ПАРТИИ', 'READY TO PLAY')}</span>
          <button className="text-button" onClick={() => current ? go('game') : openSetup()}>{current ? t('Продолжить', 'Resume') : t('К игре', 'Play')} <ChevronRight size={16} /></button></div>
      </section>
      <div className="dashboard-side">
        <section className="launch-card">
          <div className="section-icon"><Zap size={19} /></div>
          <h2>{current ? t('Вернуться к игре', 'Back to your game') : t('Быстрый старт', 'Quick start')}</h2>
          <p>{current ? t('Позиция и показания часов сохранены.', 'Your position and clocks are saved.') : t('Выберите соперника и сыграйте с движком прямо на компьютере.', 'Choose an opponent and play locally against an engine.')}</p>
          <button className="primary" onClick={() => current ? go('game') : openSetup()}><Play size={15} fill="currentColor" /> {current ? t('Продолжить партию', 'Resume game') : t('Начать партию', 'Start game')} <ArrowRight size={16} /></button>
        </section>
        <section className="daily-card">
          <div className="daily-art"><Crosshair size={75} strokeWidth={0.7} /></div>
          <div className="section-icon cyan"><Crosshair size={18} /></div>
          <h2>{t('Задача дня', 'Daily puzzle')}</h2>
          <p>{daily ? [themes[daily.themes.find(theme => themes[theme]) ?? ''] ?? t('Тактика', 'Tactics'), daily.rating].join(' · ') : t('База задач Lichess', 'Lichess puzzle collection')}</p>
          <button className="text-button accent" onClick={() => { useLab.setState({ puzzleId: daily?.id, puzzleTheme: undefined }); go('tactics') }}>
            {dailySolved ? t('Решить снова', 'Try again') : t('Решить задачу', 'Solve puzzle')} <ArrowRight size={15} />
          </button>
        </section>
        <section className="overview-metrics">
          <div className="row between"><h2>{t('Ваши результаты', 'Your results')}</h2><IconButton title={t('Статистика', 'Statistics')} action={() => go('stats')}><TrendingUp size={17} /></IconButton></div>
          <div className="metrics-row">
            <div><strong>{stats.games.length}</strong><small>{t('Партий', 'Games')}</small></div>
            <div><strong>{stats.wins}</strong><small>{t('Побед', 'Wins')}</small></div>
            <div><strong>{stats.accuracy == null ? '—' : stats.accuracy.toFixed(0) + '%'}</strong><small>{t('Точность', 'Accuracy')}</small></div>
          </div>
        </section>
      </div>
    </div>
    <div className="dashboard-bottom">
      <section className="panel stack">
        <div className="row between"><h2><FolderClock size={18} /> {t('Последние партии', 'Recent games')}</h2><button className="text-button" onClick={() => go('history')}>{t('Архив', 'Archive')} <ChevronRight size={15} /></button></div>
        {recent.length ? recent.map(game => <button className="record-link" key={game.id} onClick={() => analyse(game.fen, game.plies.map(p => p.uci), undefined, game.id)}>
          <span>{game.headers?.Event ?? (game.config.engine === 'maia' ? 'Maia Chess' : 'Stockfish')}</span>
          <small>{new Date(game.created).toLocaleDateString()} · {game.plies.length} {t('полуходов', 'plies')}</small><ChevronRight size={15} /></button>)
          : <Empty>{t('Сыграйте или импортируйте партию, чтобы заполнить историю.', 'Play or import a game to start your history.')}</Empty>}
      </section>
      <section className="panel stack">
        <div className="row between"><h2><TrendingUp size={18} /> {t('Прогресс', 'Progress')}</h2><button className="text-button" onClick={() => go('stats')}>{t('Отчёт', 'Report')} <ChevronRight size={15} /></button></div>
        {stats.curve.length && stats.rated ? <div className="dashboard-chart"><ResponsiveContainer>
          <AreaChart data={stats.curve}><XAxis dataKey="number" hide /><YAxis hide domain={['dataMin - 8', 'dataMax + 8']} /><Tooltip contentStyle={{ background: '#181e1e', borderColor: '#2f3837' }} />
            <Area dataKey="rating" name={t('Локальный рейтинг', 'Local rating')} stroke="var(--accent)" fill="#c5f27822" strokeWidth={2} /></AreaChart>
        </ResponsiveContainer></div> : <Empty>{t('График рейтинга появится после завершённой партии с оценённым по Elo соперником.', 'Your rating chart appears after a completed game against a rated opponent.')}</Empty>}
      </section>
      <section className="panel stack">
        <div className="row between"><h2><BookOpen size={18} /> {t('Избранные дебюты', 'Favourite openings')}</h2><button className="text-button" onClick={() => go('openings')}><ChevronRight size={16} /></button></div>
        {favorites.length ? favorites.map(o => <button className="record-link" onClick={() => analyse(START, o.moves)} key={o.id}><span>{openingName(o, language === 'ru')}</span><small>{o.eco}</small></button>)
          : <Empty>{t('Отметьте варианты звёздочкой в библиотеке.', 'Star lines in the openings library.')}</Empty>}
      </section>
      <section className="panel stack">
        <div className="row between"><h2><Crosshair size={18} /> {t('Следующая тренировка', 'Next training')}</h2><button className="text-button" onClick={() => go('coach')}>{t('Тренер', 'Coach')} <ChevronRight size={15} /></button></div>
        {weaknesses.length ? <button className="record-link" onClick={() => go('coach')}><span>{t('Повторить позиции с ошибками', 'Review positions with mistakes')}</span><small>{weaknesses.length}</small></button>
          : <button className="record-link" onClick={() => go('tactics')}><span>{t('Тактика по вашему уровню', 'Tactics at your level')}</span><ArrowRight size={16} /></button>}
      </section>
    </div>
  </>
}

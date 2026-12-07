import { useEffect, useMemo, useState } from 'react'
import { BookOpen, Check, ChevronRight, Download, GitBranch, Play, Search, Star, Upload } from 'lucide-react'
import { type Color } from 'chess.js'
import { fenKey, replay, START, variation } from '../core/chess'
import { identifyOpening, openingCategories, openingGuide, openingIndex, openingName, openingStyles } from '../core/study'
import { displayScore, engineSearch, stopEngine } from '../core/engine'
import { parsePgn } from '../core/pgn'
import { getOpeningBook, type OpeningBook } from '../core/opening-book'
import { defaultConfig } from '../core/game'
import { CoachButton } from './AiCoach'
import { inspectPosition } from '../core/position-report'
import { analyse, exportFile, useLab } from '../core/store'
import type { EngineLine, Game, Opening, OpeningProgress } from '../core/types'
import { Board, BoardNav, Empty, Field, IconButton, PageHeader, PositionThumbnail, Toggle, useCorpus, useFile, useFlip } from '../ui/common'
import { SplitGrip } from '../ui/SplitGrip'

const shelves = [
  ['all', 'Все дебюты'], ['popular', 'Популярные в архиве'], ['beginner', 'Для начинающих'],
  ['Агрессивные', 'Агрессивные'], ['Позиционные', 'Позиционные'], ['Гамбитные', 'Гамбиты'],
  ['white', 'За белых'], ['black', 'Защиты за чёрных'], ['blitz', 'Для блица'],
  ['rapid', 'Для рапида'], ['classical', 'Для классики'], ['unusual', 'Необычные'],
  ['favorite', 'Избранное'], ['repertoire', 'Репертуар'], ['due', 'К повторению'],
]
const starter = /^(Italian Game|London System|Scandinavian Defense|Four Knights Game)(:|$)/i
const unusual = /^(Grob Opening|Ware Opening|Polish Opening|Bird Opening|Nimzowitsch Defense)(:|$)/i
const overviewFamilies = ['Italian Game', 'Sicilian Defense', 'Queen\'s Gambit', 'Caro-Kann Defense', 'Ruy Lopez', 'French Defense',
  'London System', 'King\'s Indian Defense', 'English Opening', 'Scandinavian Defense', 'Slav Defense', 'Scotch Game']
const familyName = (o: Opening) => o.name.split(':')[0]
const colorOf = (o: Opening) => /Defense/i.test(familyName(o)) ? 'b' : 'w'
const lineLength = (o: Opening) => o.moves.length <= 6 ? 'Короткая' : o.moves.length <= 12 ? 'Средняя' : 'Длинная'
const studyLevel = (o: Opening) => starter.test(o.name) && o.moves.length <= 8 ? 'Начальный' : o.moves.length <= 12 ? 'Средний' : 'Продвинутый'
const controlName = (g: Game) => {
  const match = /^(\d+)(?:\+(\d+))?$/.exec(g.headers?.TimeControl ?? '')
  if (!match) return 'Не указан или многоступенчатый'
  const estimate = Number(match[1]) + 40 * Number(match[2] ?? 0)
  return estimate < 180 ? 'Пуля' : estimate < 600 ? 'Блиц' : estimate < 1800 ? 'Рапид' : 'Классика'
}

function archiveElo(game: Game) {
  return [game.headers?.WhiteElo, game.headers?.BlackElo].flatMap(value => value && /^\d{2,4}$/.test(value) ? [Number(value)] : [])
}

function defaultProgress(id: string): OpeningProgress {
  return { id, favorite: false, repertoire: false, stage: 0, due: 0, successes: 0, failures: 0 }
}

export function OpeningsPage({ playFrom }: { playFrom: (fen: string) => void }) {
  const { data, error } = useCorpus('openings')
  const { openings, settings, games, put, notify, go } = useLab()
  const [query, setQuery] = useState('')
  const [style, setStyle] = useState('')
  const [mode, setMode] = useState('all')
  const [studying, study] = useState(false)
  const [complexity, setComplexity] = useState('')
  const [theory, setTheory] = useState('')
  const [rating, setRating] = useState('')
  const [control, setControl] = useState('')
  const [side, setSide] = useState<Color>('w')
  const [colorFilter, setColorFilter] = useState('')
  const [id, choose] = useState('')
  const [page, setPage] = useState(0)
  const russian = settings[0].language === 'ru'
  const map = useMemo(() => new Map(openings.map(row => [row.id, row])), [openings])
  const local = useMemo(() => {
    const rated = new Map<string, Game[]>()
    const index = openingIndex(data)
    for (const game of games) {
      if (!game.imported || !game.outcome) continue
      if (rating && !archiveElo(game).some(value => value >= Number(rating) && value < Number(rating) + 400)) continue
      if (control && controlName(game) !== control) continue
      const opening = identifyOpening(game, index)
      if (!opening) continue
      const key = familyName(opening)
      const list = rated.get(key) ?? []
      list.push(game)
      rated.set(key, list)
    }
    return rated
  }, [data, games, rating, control])
  const rows = useMemo(() => {
    const key = query.trim().toLowerCase()
    const picked = data.filter(o => {
      const row = map.get(o.id)
      if (mode === 'favorite' && !row?.favorite || mode === 'repertoire' && !row?.repertoire ||
        mode === 'due' && (!row?.repertoire || row.due > Date.now())) return false
      if (colorFilter && colorOf(o) !== colorFilter || complexity && studyLevel(o) !== complexity || theory && lineLength(o) !== theory) return false
      if ((rating || control || mode === 'popular') && !local.has(familyName(o))) return false
      if (mode === 'white' && colorOf(o) !== 'w' || mode === 'black' && colorOf(o) !== 'b') return false
      if (mode === 'beginner' && studyLevel(o) !== 'Начальный' || mode === 'unusual' && !unusual.test(o.name)) return false
      if (mode === 'blitz' && (studyLevel(o) !== 'Начальный' || o.moves.length > 6)) return false
      if (mode === 'rapid' && (o.moves.length < 6 || o.moves.length > 12)) return false
      if (mode === 'classical' && (o.moves.length < 10 || !openingGuide(o))) return false
      if (openingStyles.includes(mode) && !openingCategories(o).includes(mode)) return false
      return (!style || openingCategories(o).includes(style)) &&
        (!key || [o.name, openingName(o), o.eco].some(text => text.toLowerCase().includes(key)))
    })
    if (mode === 'all' && !key && !style && !colorFilter && !complexity && !theory && !rating && !control) {
      const featured = overviewFamilies.flatMap(name => {
        const representative = picked.find(o => o.name === name)
        return representative ? [representative] : []
      })
      const ids = new Set(featured.map(opening => opening.id))
      return [...featured, ...picked.filter(opening => !ids.has(opening.id))]
    }
    if (mode !== 'popular') return picked
    const families = new Map<string, Opening>()
    for (const opening of picked) {
      const key = familyName(opening)
      if ((families.get(key)?.moves.length ?? Infinity) > opening.moves.length) families.set(key, opening)
    }
    return [...families.values()].sort((a, b) => (local.get(familyName(b))?.length ?? 0) - (local.get(familyName(a))?.length ?? 0))
  }, [data, map, query, style, mode, colorFilter, complexity, theory, local, rating, control])
  const size = studying ? 32 : 18
  const index = Math.min(page, Math.max(0, Math.ceil(rows.length / size) - 1))
  const selection = rows.find(o => o.id === id) ?? rows[index * size]
  const change = (fn: () => void) => { fn(); setPage(0) }
  const select = (opening: Opening) => { choose(opening.id); study(true) }
  const importRepertoire = useFile('.json,application/json', text => {
    const content: unknown = JSON.parse(text)
    if (!Array.isArray(content) || !content.every(row => typeof row?.id === 'string')) throw new Error('Некорректный JSON репертуара.')
    let count = 0
    for (const item of content) {
      let opening = data.find(o => o.id === item.id && (!item.name || o.name === item.name))
      if (!opening && item.custom === true && typeof item.name === 'string' &&
        Array.isArray(item.moves) && item.moves.length && item.moves.length <= 1600 && item.moves.every((move: unknown) => typeof move === 'string')) {
        try {
          const position = replay(START, item.moves)
          opening = { id: crypto.randomUUID(), name: item.name.slice(0, 100), eco: '—', moves: item.moves, key: fenKey(position.fen()), custom: true }
          put('customOpenings', opening)
        } catch { continue }
      }
      if (opening) { put('openings', { ...(map.get(opening.id) ?? defaultProgress(opening.id)), repertoire: true }); count++ }
    }
    notify('Импортировано вариантов: ' + count)
  })
  const exportRepertoire = () => exportFile('chess-lab-repertoire.json', JSON.stringify(
    data.filter(o => map.get(o.id)?.repertoire).map(o => ({ id: o.id, name: o.name, eco: o.eco, moves: o.moves, custom: o.custom })), null, 2), 'application/json')
  const importBookPgn = useFile('.pgn,text/plain', source => {
    const games = parsePgn(source)
    let imported = 0
    for (const game of games) {
      if (game.fen !== START) continue
      const main = game.plies.map(row => row.uci)
      for (const [i, moves] of [main, ...(game.pgn?.branches.map(row => row.moves) ?? [])].entries()) {
        if (!moves.length) continue
        const id = crypto.randomUUID()
        const name = ((game.headers?.Event ?? 'Линия PGN') + (i ? ' · вариант ' + i : '')).slice(0, 100)
        put('customOpenings', { id, name, moves, eco: game.headers?.ECO || '—', key: fenKey(replay(START, moves).fen()), custom: true })
        put('openings', { ...defaultProgress(id), repertoire: true })
        imported++
      }
    }
    notify(imported ? 'Линий в репертуаре: ' + imported : 'Для книги нужны линии из начальной позиции.', imported ? 'ok' : 'error')
  })
  function exportBookPgn() {
    const games = data.filter(row => map.get(row.id)?.repertoire).map(row => {
      const board = replay(START, row.moves)
      board.setHeader('Event', row.name.replace(/["\r\n]/g, ' '))
      board.setHeader('ECO', row.eco)
      board.setHeader('Result', '*')
      return board.pgn()
    })
    if (games.length) exportFile('chess-lab-repertoire.pgn', games.join('\n\n'))
    else notify('Добавьте линии в репертуар.', 'error')
  }
  return <><PageHeader title="Библиотека дебютов" subtitle={data.length ? data.length.toLocaleString('ru') + ' вариантов, репертуар и повторение' : 'Локальный каталог Lichess Chess Openings'}>
    {studying && <button className="secondary" onClick={() => { study(false); setPage(0) }}>К обзору</button>}
    <button className="secondary" onClick={importRepertoire} title="Импорт репертуара JSON"><Upload size={16} /> JSON</button><button className="secondary" onClick={exportRepertoire} title="Экспорт репертуара JSON"><Download size={16} /> JSON</button>
    <button className="secondary" onClick={importBookPgn}><Upload size={16} /> Импорт PGN</button><button className="secondary" onClick={exportBookPgn}><Download size={16} /> Экспорт PGN</button>
  </PageHeader>
    {!studying && <div className="filter-bar library-filters">
      <Field label="Поиск"><div className="search"><Search size={16} /><input value={query} placeholder="Название или ECO" onChange={e => { setQuery(e.target.value); setPage(0) }} /></div></Field>
      <Field label="Стиль"><select value={style} onChange={e => { setStyle(e.target.value); setPage(0) }}><option value="">Все категории</option>{openingStyles.map(x => <option key={x}>{x}</option>)}</select></Field>
      <Field label="Цвет"><select value={colorFilter} onChange={e => change(() => setColorFilter(e.target.value))}><option value="">Любой цвет</option><option value="w">Белые</option><option value="b">Чёрные</option></select></Field>
      <Field label="Сложность"><select value={complexity} onChange={e => change(() => setComplexity(e.target.value))}><option value="">Любая</option>{['Начальный', 'Средний', 'Продвинутый'].map(x => <option key={x}>{x}</option>)}</select></Field>
      <Field label="Объём линии"><select value={theory} onChange={e => change(() => setTheory(e.target.value))}><option value="">Любой</option>{['Короткая', 'Средняя', 'Длинная'].map(x => <option key={x}>{x}</option>)}</select></Field>
      <Field label="Elo в PGN"><select value={rating} onChange={e => change(() => setRating(e.target.value))}><option value="">Любой</option>{[800, 1200, 1600, 2000, 2400].map(x => <option key={x} value={x}>{x}–{x + 399}</option>)}</select></Field>
      <Field label="Контроль в PGN"><select value={control} onChange={e => change(() => setControl(e.target.value))}><option value="">Любой</option>{['Пуля', 'Блиц', 'Рапид', 'Классика'].map(x => <option key={x}>{x}</option>)}</select></Field>
    </div>}
    {!studying &&
      <div className="segmented opening-shelves">{shelves.map(([key, label]) =>
        <button key={key} className={mode === key ? 'selected' : ''} onClick={() => change(() => setMode(key))}>{label}</button>)}</div>}
    {mode === 'popular' && !studying && <div className="row wrap small muted">Выборка из завершённых партий PGN в локальной истории. <button className="text-button" onClick={() => go('import')}>Загрузить PGN</button></div>}
    {!studying && ['blitz', 'rapid', 'classical'].includes(mode) && <p className="small muted">{mode === 'blitz' ? 'Короткие линии из подборки для начинающих.' : mode === 'rapid' ? 'Линии средней длины для практики.' : 'Развёрнутые линии с заметками о планах и ловушках.'}</p>}
    {selection && studying && <div className="opening-layout">
      <section className="panel library-list">
        <h2><BookOpen size={17} /> Варианты <small>{rows.length.toLocaleString('ru')}</small></h2>
        {rows.slice(index * size, (index + 1) * size).map(o => <button className={'library-entry ' + (o.id === selection.id ? 'selected' : '')} key={o.id} onClick={() => choose(o.id)}>
          <span className="mono">{o.eco}</span><span>{openingName(o, russian)}</span>{map.get(o.id)?.favorite && <Star size={13} fill="currentColor" />}</button>)}
        <div className="board-nav"><button className="text-button" disabled={!index} onClick={() => setPage(index - 1)}>Назад</button>
          <span className="muted mono">{index + 1} / {Math.ceil(rows.length / size)}</span>
          <button className="text-button" disabled={(index + 1) * size >= rows.length} onClick={() => setPage(index + 1)}>Далее</button></div>
      </section>
      <OpeningRoom key={selection.id + side} opening={selection} all={data} progress={map.get(selection.id) ?? defaultProgress(selection.id)}
        side={side} setSide={setSide} russian={russian} local={local.get(familyName(selection)) ?? []} choose={o => {
          setQuery(''); setStyle(''); setMode('all'); setColorFilter(''); setComplexity(''); setTheory(''); setRating(''); setControl(''); select(o)
        }} playFrom={playFrom} />
    </div>}
    {selection && !studying && <section className="opening-overview">
      <div className="opening-cards">{rows.slice(index * size, (index + 1) * size).map(opening =>
        <button key={opening.id} className="panel opening-card library-entry" onClick={() => select(opening)}>
          <PositionThumbnail fen={opening.key} /><span><strong>{openingName(opening, russian)}</strong>
            {russian && openingName(opening) !== opening.name && <small>{opening.name}</small>}
            <small>{opening.eco} · {studyLevel(opening)}{mode === 'popular' ? ' · ' + local.get(familyName(opening))?.length + ' партий' : ''}</small></span>
          <ChevronRight size={15} />
        </button>)}</div>
      {rows.length > size && <div className="board-nav"><button className="text-button" disabled={!index} onClick={() => setPage(index - 1)}>Назад</button>
        <span className="muted mono">{index + 1} / {Math.ceil(rows.length / size)}</span>
        <button className="text-button" disabled={(index + 1) * size >= rows.length} onClick={() => setPage(index + 1)}>Далее</button></div>}
    </section>}
    {!selection && <Empty>{error || (data.length ? 'Подходящих вариантов нет.' : 'Открываем библиотеку…')}</Empty>}
  </>
}

function OpeningRoom({ opening, all, progress, side, setSide, russian, local, choose, playFrom }: {
  opening: Opening; all: Opening[]; progress: OpeningProgress; side: Color; setSide: (side: Color) => void; russian: boolean;
  local: Game[]; choose: (o: Opening) => void; playFrom: (fen: string) => void
}) {
  const [at, setAt] = useState(opening.moves.length)
  const [flip, turn] = useFlip(side === 'b')
  const [training, train] = useState(false)
  const [shuffle, setShuffle] = useState(false)
  const [attempt, setAttempt] = useState<string[]>([])
  const [feedback, setFeedback] = useState('')
  const [madeError, setMadeError] = useState(false)
  const [complete, setComplete] = useState(false)
  const [panel, showPanel] = useState('study')
  const [books, setBooks] = useState<readonly OpeningBook[]>()
  const [bookError, setBookError] = useState('')
  const custom = useLab(state => state.customOpenings)
  const progressRows = useLab(state => state.openings)
  const [evaluation, setEvaluation] = useState<{ fen: string; line?: EngineLine; error?: string }>()
  const moves = training ? attempt : opening.moves.slice(0, at)
  const board = replay(START, moves)
  useEffect(() => {
    if (panel !== 'book') return
    let active = true
    void getOpeningBook(custom).then(rows => { if (active) { setBooks(rows); setBookError('') } })
      .catch(error => { if (active) setBookError(String(error)) })
    return () => { active = false }
  }, [panel, custom])
  const own = new Set(progressRows.filter(row => row.repertoire).map(row => row.id))
  const continuationsHere = panel === 'book' ? books?.flatMap(book =>
    book.options(board, moves, { ...defaultConfig, repertoire: 'personal' }, own)) : undefined
  const san = useMemo(() => variation(START, opening.moves), [opening])
  const text = openingGuide(opening)
  const facts = useMemo(() => inspectPosition(board), [opening, at, attempt, training])
  const controls = new Map<string, number>()
  const ratings = new Map<number, number>()
  for (const game of local) {
    const control = controlName(game)
    controls.set(control, (controls.get(control) ?? 0) + 1)
    for (const elo of archiveElo(game)) {
      const range = Math.floor(elo / 400) * 400
      ratings.set(range, (ratings.get(range) ?? 0) + 1)
    }
  }
  const white = local.filter(g => g.outcome?.winner === 'w').length
  const black = local.filter(g => g.outcome?.winner === 'b').length
  const percent = (value: number) => Math.round(value * 100 / local.length) + '%'
  useEffect(() => () => stopEngine('analysis'), [])
  const options = useMemo(() => all.filter(o => o.id !== opening.id &&
    o.moves.length > at && opening.moves.slice(0, at).every((move, i) => o.moves[i] === move)).slice(0, 7), [opening, all, at])
  const family = useMemo(() => all.filter(o => o.name.split(':')[0] === opening.name.split(':')[0] &&
    o.moves.length >= 4 && o.moves.slice(0, 2).every((move, i) => opening.moves[i] === move)).slice(0, 80), [all, opening])
  const pool = shuffle ? [opening, ...family] : [opening]
  const matching = pool.filter(candidate => moves.every((move, i) => candidate.moves[i] === move))
  const continuations = matching.map(row => row.moves[moves.length]).filter(Boolean)
  const write = (patch: Partial<OpeningProgress>) => useLab.getState().put('openings', { ...progress, ...patch })
  function finish(clean: boolean) {
    setComplete(true)
    setFeedback(clean ? 'Вариант воспроизведён.' : 'Повторите вариант, чтобы закрепить порядок ходов.')
    const stage = clean ? Math.min(6, progress.stage + 1) : 0
    write({ stage, due: Date.now() + [0.2, 1, 3, 7, 14, 30, 60][stage] * 86_400_000,
      successes: progress.successes + Number(clean), failures: progress.failures + Number(!clean), repertoire: true })
  }
  useEffect(() => {
    if (!training || complete || board.turn() === side) return
    if (!continuations.length) { finish(!madeError); return }
    const timer = setTimeout(() => setAttempt(current => [...current, continuations[Math.floor(Math.random() * continuations.length)]]), 260)
    return () => clearTimeout(timer)
  }, [training, complete, moves.length, side])
  useEffect(() => {
    if (training && !complete && !continuations.length && board.turn() === side) finish(!madeError)
  }, [training, complete, moves.length, side])
  function start() {
    setAttempt([]); setFeedback(''); setMadeError(false); setComplete(false); train(true)
  }
  return <div className="workspace opening-content">
    <div className="board-column">
      <div className="section-heading"><span className="tag green mono">{opening.eco}</span><h2>{openingName(opening, russian)}</h2></div>
      <Board fen={board.fen()} last={moves.at(-1)} flip={flip} canMove={training && !complete && board.turn() === side} playMove={uci => {
        if (!continuations.includes(uci)) { setFeedback('Этот ход не входит в выбранную линию.'); setMadeError(true); return false }
        setFeedback(''); setAttempt(current => [...current, uci]); return true
      }} />
      <BoardNav current={training ? moves.length : at} last={training ? Math.max(moves.length, ...matching.map(o => o.moves.length)) : opening.moves.length}
        navigate={n => { train(false); setAt(Math.min(n, opening.moves.length)) }} flip={turn}>
        <IconButton title={progress.favorite ? 'Убрать из избранного' : 'В избранное'} action={() => write({ favorite: !progress.favorite })}>
          <Star size={17} fill={progress.favorite ? 'currentColor' : 'none'} /></IconButton></BoardNav>
    </div>
    <SplitGrip />
    <section className="panel stack">
      <CoachButton context={{ scope: 'opening:' + opening.id, label: openingName(opening), openingId: opening.id, start: START, moves }}
        text="ИИ-консультант по дебюту" />
      <div className="segmented">{[['study', 'Линия'], ['ideas', 'Идеи'], ['stats', 'Статистика'], ['book', 'Книга']].map(([key, label]) =>
        <button key={key} className={panel === key ? 'selected' : ''} onClick={() => showPanel(key)}>{label}</button>)}</div>
      {panel === 'ideas' && <div className="stack">
        {russian && openingName(opening) !== opening.name && <p>{opening.name}</p>}
        <div className="row wrap"><span className="tag">{studyLevel(opening)}</span><span className="tag">Линия · {lineLength(opening).toLowerCase()}</span></div>
        <p className="small muted">Сложность ориентировочная. Объём указан для выбранной последовательности из {opening.moves.length} полуходов.</p>
        {text && <><h3>Стратегическая идея</h3><p>{text[0]}</p><h3>Риск и типичная ошибка</h3><p>{text[1]}</p><h3>Тактический мотив</h3><p>{text[2]}</p></>}
        <h3>Плюсы и уязвимости позиции</h3>
        <p className="small">Контроль центра · белые {facts.white.centerControl.join(', ') || '—'} · чёрные {facts.black.centerControl.join(', ') || '—'}.</p>
        <p className="small">Фигуры под ударом без защиты · белые {facts.white.hanging.map(p => p.square).join(', ') || '—'} · чёрные {facts.black.hanging.map(p => p.square).join(', ') || '—'}.</p>
        <button className="secondary" onClick={() => {
          const fen = board.fen()
          setEvaluation({ fen })
          void engineSearch('analysis', { fen: START, moves, depth: 17, timeMs: 650, multiPv: 2 })
            .then(result => setEvaluation({ fen, line: result.lines[0] }))
            .catch(error => setEvaluation({ fen, error: String(error) }))
        }}>Оценить Stockfish</button>
        {evaluation?.fen === board.fen() && <p className="small muted">{evaluation.error || (evaluation.line ?
          displayScore(evaluation.line, board.turn() === 'w' ? 1 : -1) + ' за белых · глубина ' + evaluation.line.depth : 'Расчёт…')}</p>}
      </div>}
      {panel === 'stats' && <div className="stack">
        <h3>Локальная выборка семейства</h3>
        {local.length ? <><p className="small muted">Источник · завершённые импортированные партии PGN. Выборка · {local.length}.</p>
          <p>Белые {percent(white)} · чёрные {percent(black)} · ничьи {percent(local.length - white - black)}</p>
          <h3>Рейтинг участников</h3>{ratings.size ? [...ratings].sort(([a], [b]) => a - b).map(([elo, count]) =>
            <div className="record-line" key={elo}><span>{elo}–{elo + 399}</span><strong>{count}</strong></div>) : <p className="small muted">В заголовках PGN нет Elo.</p>}
          <h3>Контроль времени</h3>{[...controls].map(([name, count]) => <div className="record-line" key={name}><span>{name}</span><strong>{count}</strong></div>)}
        </> : <Empty>Импортируйте завершённые партии для статистики этого семейства.</Empty>}
      </div>}
      {panel === 'book' && <div className="stack">
        <h3>Продолжения моего репертуара</h3>
        {bookError ? <p className="error">{bookError}</p> : !continuationsHere ? <p className="muted">Строим индекс…</p> :
          continuationsHere.length ? <>
            <p className="small muted">Вес равен числу совместимых линий. Нажмите ход, чтобы проверить продолжение.</p>
            {continuationsHere.map((edge, i) => <button className="record-link" key={edge.uci + ':' + i}
              onClick={() => analyse(START, [...moves, edge.uci])}>
              <strong>{variation(board.fen(), [edge.uci])[0]}</strong><span>{edge.name}</span><small>{edge.weight}{edge.exact ? '' : ' · транспозиция'}</small>
            </button>)}
          </> : <Empty>В вашем репертуаре нет продолжений для этой позиции.</Empty>}
        <button className="text-button" onClick={() => write({ repertoire: !progress.repertoire })}>{progress.repertoire ? 'Убрать линию из репертуара' : 'Добавить линию в репертуар'}</button>
      </div>}
      {panel === 'study' && <>
      <div className="row wrap">{openingCategories(opening).map(x => <span className="tag" key={x}>{x}</span>)}</div>
      {!training && <div className="moves-grid">{san.map((move, i) => <button className={i + 1 === at ? 'selected' : ''} key={i} onClick={() => setAt(i + 1)}><small>{i + 1}</small> {move}</button>)}</div>}
      {feedback && <p className={complete && !madeError ? 'positive' : 'muted'}>{feedback}</p>}
      <button className="secondary" onClick={() => write({ repertoire: !progress.repertoire })}>{progress.repertoire ? <Check size={16} /> : <BookOpen size={16} />}
        {progress.repertoire ? 'В репертуаре · убрать' : 'Добавить в репертуар'}</button>
      {opening.custom && <button className="text-button danger" onClick={() => {
        useLab.getState().remove('customOpenings', opening.id)
        useLab.getState().remove('openings', opening.id)
      }}>Удалить мою линию</button>}
      <Field label="Тренировать за"><select value={side} onChange={e => setSide(e.target.value as Color)}><option value="w">Белых</option><option value="b">Чёрных</option></select></Field>
      <Toggle label="Случайные ответы в семействе" value={shuffle} onChange={value => { setShuffle(value); train(false) }} />
      <button className="primary" onClick={start}><Play size={16} /> {training ? 'Начать тренировку заново' : 'Тренировка по памяти'}</button>
      {training && <button className="text-button" onClick={() => { setMadeError(true); setFeedback('Ходы: ' + variation(board.fen(), [...new Set(continuations)].slice(0, 1)).join(' ')) }}>Подсказка</button>}
      <button className="secondary" onClick={() => playFrom(board.fen())}>Тренироваться против движка</button>
      <p className="muted small">Успешно: {progress.successes} · Повторить: {progress.due ? new Date(progress.due).toLocaleDateString() : 'сегодня'}</p>
      {!training && options.length > 0 && <div className="subsection stack"><h3><GitBranch size={16} /> Продолжения</h3>
        {options.map(o => <button key={o.id} className="record-link" onClick={() => choose(o)}><small>{o.eco}</small><span>{openingName(o, russian)}</span><ChevronRight size={14} /></button>)}</div>}
      <button className="text-button" onClick={() => analyse(START, moves)}>Открыть в анализе <ChevronRight size={15} /></button>
      </>}
    </section>
  </div>
}

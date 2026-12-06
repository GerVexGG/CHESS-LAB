import { useEffect, useMemo, useState } from 'react'
import { BookOpen, Check, ChevronRight, Download, GitBranch, Play, Search, Star, Upload } from 'lucide-react'
import { type Color } from 'chess.js'
import { fenKey, replay, START, variation } from '../core/chess'
import { openingCategories, openingGuide, openingName, openingStyles } from '../core/study'
import { analyse, exportFile, useLab } from '../core/store'
import type { Opening, OpeningProgress } from '../core/types'
import { Board, BoardNav, Empty, Field, IconButton, PageHeader, Toggle, useCorpus, useFile, useFlip } from '../ui/common'

function defaultProgress(id: string): OpeningProgress {
  return { id, favorite: false, repertoire: false, stage: 0, due: 0, successes: 0, failures: 0 }
}

export function OpeningsPage({ playFrom }: { playFrom: (fen: string) => void }) {
  const { data, error } = useCorpus('openings')
  const { openings, settings, put, notify } = useLab()
  const [query, setQuery] = useState('')
  const [style, setStyle] = useState('')
  const [mode, setMode] = useState('all')
  const [side, setSide] = useState<Color>('w')
  const [colorFilter, setColorFilter] = useState('')
  const [id, choose] = useState('')
  const [page, setPage] = useState(0)
  const russian = settings[0].language === 'ru'
  const map = useMemo(() => new Map(openings.map(row => [row.id, row])), [openings])
  const rows = useMemo(() => {
    const key = query.trim().toLowerCase()
    return data.filter(o => {
      const row = map.get(o.id)
      if (mode === 'favorite' && !row?.favorite || mode === 'repertoire' && !row?.repertoire ||
        mode === 'due' && (!row?.repertoire || row.due > Date.now())) return false
      if (colorFilter && (o.moves.length % 2 === 0 ? 'b' : 'w') !== colorFilter) return false
      return (!style || openingCategories(o).includes(style)) &&
        (!key || [o.name, openingName(o), o.eco].some(text => text.toLowerCase().includes(key)))
    })
  }, [data, map, query, style, mode, colorFilter])
  const index = Math.min(page, Math.max(0, Math.ceil(rows.length / 35) - 1))
  const selection = rows.find(o => o.id === id) ?? rows[index * 35]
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
  return <><PageHeader title="Библиотека дебютов" subtitle={data.length ? data.length.toLocaleString('ru') + ' вариантов, репертуар и повторение' : 'Локальный каталог Lichess Chess Openings'}>
    <button className="secondary" onClick={importRepertoire}><Upload size={16} /> Импорт</button><button className="secondary" onClick={exportRepertoire}><Download size={16} /> Репертуар</button>
  </PageHeader>
    <div className="filter-bar library-filters">
      <Field label="Поиск"><div className="search"><Search size={16} /><input value={query} placeholder="Название или ECO" onChange={e => { setQuery(e.target.value); setPage(0) }} /></div></Field>
      <Field label="Стиль"><select value={style} onChange={e => { setStyle(e.target.value); setPage(0) }}><option value="">Все категории</option>{openingStyles.map(x => <option key={x}>{x}</option>)}</select></Field>
      <Field label="Последний ход линии"><select value={colorFilter} onChange={e => { setColorFilter(e.target.value); setPage(0) }}><option value="">Любой цвет</option><option value="w">Белые</option><option value="b">Чёрные</option></select></Field>
      <Field label="Тренировать за"><select value={side} onChange={e => setSide(e.target.value as Color)}><option value="w">Белых</option><option value="b">Чёрных</option></select></Field>
    </div>
    <div className="segmented below-small">{[['all', 'Все'], ['favorite', 'Избранное'], ['repertoire', 'Репертуар'], ['due', 'К повторению']].map(([key, label]) =>
      <button key={key} className={mode === key ? 'selected' : ''} onClick={() => { setMode(key); setPage(0) }}>{label}</button>)}</div>
    {selection ? <div className="opening-layout">
      <section className="panel library-list">
        <h2><BookOpen size={17} /> Варианты <small>{rows.length.toLocaleString('ru')}</small></h2>
        {rows.slice(index * 35, (index + 1) * 35).map(o => <button className={'library-entry ' + (o.id === selection.id ? 'selected' : '')} key={o.id} onClick={() => choose(o.id)}>
          <span className="mono">{o.eco}</span><span>{openingName(o, russian)}</span>{map.get(o.id)?.favorite && <Star size={13} fill="currentColor" />}</button>)}
        <div className="board-nav"><button className="text-button" disabled={!index} onClick={() => setPage(index - 1)}>Назад</button>
          <span className="muted mono">{index + 1} / {Math.ceil(rows.length / 35)}</span>
          <button className="text-button" disabled={(index + 1) * 35 >= rows.length} onClick={() => setPage(index + 1)}>Далее</button></div>
      </section>
      <OpeningRoom key={selection.id + side} opening={selection} all={data} progress={map.get(selection.id) ?? defaultProgress(selection.id)}
        side={side} russian={russian} choose={o => { setQuery(''); setStyle(''); setMode('all'); setColorFilter(''); choose(o.id) }} playFrom={playFrom} />
    </div> : <Empty>{error || (data.length ? 'Подходящих вариантов нет.' : 'Открываем библиотеку…')}</Empty>}
  </>
}

function OpeningRoom({ opening, all, progress, side, russian, choose, playFrom }: {
  opening: Opening; all: Opening[]; progress: OpeningProgress; side: Color; russian: boolean; choose: (o: Opening) => void; playFrom: (fen: string) => void
}) {
  const [at, setAt] = useState(opening.moves.length)
  const [flip, turn] = useFlip(side === 'b')
  const [training, train] = useState(false)
  const [shuffle, setShuffle] = useState(false)
  const [attempt, setAttempt] = useState<string[]>([])
  const [feedback, setFeedback] = useState('')
  const [madeError, setMadeError] = useState(false)
  const [complete, setComplete] = useState(false)
  const moves = training ? attempt : opening.moves.slice(0, at)
  const board = replay(START, moves)
  const san = useMemo(() => variation(START, opening.moves), [opening])
  const text = openingGuide(opening)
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
  return <div className="opening-content">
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
    <section className="panel stack">
      <div className="row wrap">{openingCategories(opening).map(x => <span className="tag" key={x}>{x}</span>)}</div>
      {!training && <div className="moves-grid">{san.map((move, i) => <button className={i + 1 === at ? 'selected' : ''} key={i} onClick={() => setAt(i + 1)}><small>{i + 1}</small> {move}</button>)}</div>}
      {feedback && <p className={complete && !madeError ? 'positive' : 'muted'}>{feedback}</p>}
      {text && !training && <div className="stack subsection"><h3>Идея семейства</h3><p className="small muted">{text[0]}</p>
        <h3>Типичная ошибка</h3><p className="small muted">{text[1]}</p><h3>Тактический мотив</h3><p className="small muted">{text[2]}</p></div>}
      <button className="secondary" onClick={() => write({ repertoire: !progress.repertoire })}>{progress.repertoire ? <Check size={16} /> : <BookOpen size={16} />}
        {progress.repertoire ? 'В репертуаре · убрать' : 'Добавить в репертуар'}</button>
      {opening.custom && <button className="text-button danger" onClick={() => {
        useLab.getState().remove('customOpenings', opening.id)
        useLab.getState().remove('openings', opening.id)
      }}>Удалить мою линию</button>}
      <Toggle label="Случайные ответы в семействе" value={shuffle} onChange={value => { setShuffle(value); train(false) }} />
      <button className="primary" onClick={start}><Play size={16} /> {training ? 'Начать тренировку заново' : 'Тренировка по памяти'}</button>
      {training && <button className="text-button" onClick={() => { setMadeError(true); setFeedback('Ходы: ' + variation(board.fen(), [...new Set(continuations)].slice(0, 1)).join(' ')) }}>Подсказка</button>}
      <button className="secondary" onClick={() => playFrom(board.fen())}>Тренироваться против движка</button>
      <p className="muted small">Успешно: {progress.successes} · Повторить: {progress.due ? new Date(progress.due).toLocaleDateString() : 'сегодня'}</p>
      {!training && options.length > 0 && <div className="subsection stack"><h3><GitBranch size={16} /> Продолжения</h3>
        {options.map(o => <button key={o.id} className="record-link" onClick={() => choose(o)}><small>{o.eco}</small><span>{openingName(o, russian)}</span><ChevronRight size={14} /></button>)}</div>}
      <button className="text-button" onClick={() => analyse(START, moves)}>Открыть в анализе <ChevronRight size={15} /></button>
    </section>
  </div>
}

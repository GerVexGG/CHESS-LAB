import { useEffect, useMemo, useRef, useState } from 'react'
import { Activity, Clipboard, FileUp, Play, Save, Upload } from 'lucide-react'
import { replay, validatePosition } from '../core/chess'
import { useLab } from '../core/store'
import { forkGame } from '../core/workbench'
import type { Game } from '../core/types'
import { Board, BoardNav, Empty, Field, PageHeader, useFile, useFlip } from '../ui/common'

export function ImportPage({ playFrom }: { playFrom: (fen: string) => void }) {
  const [text, setText] = useState('')
  const [games, setGames] = useState<Game[]>([])
  const [selected, pick] = useState(0)
  const [at, setAt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [position, setPosition] = useState('')
  const [flip, turn] = useFlip()
  const pending = useRef<Worker | null>(null)
  const game = games[selected]
  const fen = useMemo(() => game ? replay(game.fen, game.plies.slice(0, at).map(row => row.uci)).fen() : position,
    [game, at, position])
  useEffect(() => () => pending.current?.terminate(), [])

  function parse(input: string) {
    pending.current?.terminate()
    pending.current = null
    setProblem(''); setPosition(''); setGames([]); setBusy(false)
    if (!input.trim()) { setProblem('Вставьте запись партии или FEN.'); return }
    if (/^[rnbqkpRNBQKP\d/]+\s+[wb]\s/.test(input.trim())) {
      try { setPosition(validatePosition(input).fen()) }
      catch (error) { setProblem(String(error)) }
      return
    }
    setBusy(true)
    const worker = new Worker(new URL('../core/import-worker.ts', import.meta.url), { type: 'module' })
    pending.current = worker
    function complete() { worker.terminate(); if (pending.current === worker) pending.current = null; setBusy(false) }
    worker.onmessage = ({ data }: MessageEvent<{ games?: Game[]; error?: string }>) => {
      if (pending.current !== worker) return
      complete()
      if (data.games) { setGames(data.games); pick(0); setAt(0) }
      else { setGames([]); setProblem(data.error ?? 'Не удалось прочитать PGN.') }
    }
    worker.onerror = () => {
      if (pending.current !== worker) return
      complete(); setProblem('Модуль импорта завершился с ошибкой.')
    }
    worker.postMessage(input)
  }
  function receive(value: string) { setText(value); parse(value) }
  const file = useFile('.pgn,.fen,.txt,text/plain', receive)
  function drop(event: React.DragEvent) {
    event.preventDefault()
    const first = event.dataTransfer.files[0]
    if (!first) return
    if (first.size > 32_000_000) { setProblem('Размер файла превышает 32 МБ.'); return }
    void first.text().then(receive).catch(error => setProblem(String(error)))
  }
  const archive = (rows: Game[]) => {
    const state = useLab.getState()
    rows.forEach(row => state.put('games', row))
    state.notify('Сохранено партий: ' + rows.length)
  }
  function inspect() {
    const state = useLab.getState()
    state.addAnalysis(game ? { fen: game.fen, moves: game.plies.map(row => row.uci), at,
      gameId: state.games.some(row => row.id === game.id) ? game.id : undefined,
      branches: game.pgn?.branches, annotations: game.pgn?.notes } : { fen, moves: [] }, game?.headers?.Event)
  }
  return <><PageHeader title="Импорт партий и позиций" subtitle="PGN из Chess.com и Lichess, FEN или последовательность ходов">
    <button className="secondary" onClick={file}><Upload size={16} /> Открыть файл</button>
  </PageHeader>
    <div className="import-layout" onDragOver={event => event.preventDefault()} onDrop={drop}>
      <section className="panel stack import-input">
        <button className="import-drop" onClick={file}><FileUp size={25} /><strong>Перетащите PGN или FEN сюда</strong><small>или выберите файл</small></button>
        <Field label="PGN, FEN или ходы"><textarea value={text} placeholder="1. e4 e5 2. Nf3 …" rows={7}
          onChange={event => setText(event.target.value)} /></Field>
        <div className="row wrap"><button className="secondary" onClick={() => void navigator.clipboard.readText().then(receive).catch(error => setProblem(String(error)))}>
          <Clipboard size={15} /> Вставить</button><button className="primary" onClick={() => parse(text)} disabled={busy || !text.trim()}>
            {busy ? 'Читаем запись…' : 'Разобрать текст'}</button></div>
        {problem && <p className="error" role="alert">{problem}</p>}
        {games.length > 0 && <div className="stack import-index"><div className="row between"><strong>{games.length} партий</strong>
          <button className="text-button" onClick={() => archive(games)}>Сохранить все</button></div>
          {games.map((entry, i) => <button key={entry.id} className={'record-link ' + (selected === i ? 'selected' : '')}
            onClick={() => { pick(i); setAt(0) }}>
            <span>{entry.headers?.White ?? 'Белые'} — {entry.headers?.Black ?? 'Чёрные'}</span><small>{entry.headers?.Result ?? '*'}</small></button>)}</div>}
      </section>
      <section className="panel stack import-preview">
        {fen ? <>
          <div className="row between"><h2>{game?.headers?.Event ?? 'Предпросмотр позиции'}</h2>
            {game && <small className="muted">{game.plies.length} полуходов · {game.pgn?.branches.length ?? 0} вариантов</small>}</div>
          <Board fen={fen} flip={flip} last={game?.plies[at - 1]?.uci} />
          <BoardNav current={at} last={game?.plies.length ?? 0} navigate={setAt} flip={turn} />
          <div className="row wrap">
            <button className="primary" onClick={inspect}><Activity size={15} /> Открыть в анализе</button>
            {game && <button className="secondary" onClick={() => archive([game])}><Save size={15} /> Сохранить</button>}
            <button className="secondary" onClick={() => {
              if (!game) { playFrom(fen); return }
              const state = useLab.getState()
              if (!state.games.some(row => row.id === game.id)) archive([game])
              state.runGame(forkGame(game, at, 'Продолжение импортированной партии', state.settings[0].guide))
            }}><Play size={15} /> Играть отсюда</button>
          </div></> : <Empty>После разбора записи здесь появятся позиция и навигация по ходам.</Empty>}
      </section>
    </div>
  </>
}

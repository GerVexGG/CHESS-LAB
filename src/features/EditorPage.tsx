import { useMemo, useState } from 'react'
import { Activity, ArrowDownUp, Clipboard, Eraser, Play, Redo2, RotateCcw, Save, Trash2, Undo2 } from 'lucide-react'
import type { PositionDataType } from 'react-chessboard'
import { START, validatePosition } from '../core/chess'
import { analyse, copyText, exportFile, useLab } from '../core/store'
import { Board, Empty, Field, IconButton, PageHeader, Piece, Toggle, useFlip, useHotkey } from '../ui/common'
import { SplitGrip } from '../ui/SplitGrip'
import { CoachButton } from './AiCoach'

const files = 'abcdefgh'
function unpack(fen: string): PositionDataType {
  const grid: PositionDataType = {}
  fen.split(' ')[0].split('/').forEach((row, r) => {
    let col = 0
    for (const c of row) {
      if (/[1-8]/.test(c)) col += Number(c)
      else grid[files[col++] + (8 - r)] = { pieceType: (c === c.toUpperCase() ? 'w' : 'b') + c.toUpperCase() }
    }
  })
  return grid
}

function pack(grid: PositionDataType) {
  const rows: string[] = []
  for (let rank = 8; rank >= 1; rank--) {
    let row = '', empty = 0
    for (const file of files) {
      const piece = grid[file + rank]?.pieceType
      if (!piece) { empty++; continue }
      if (empty) { row += empty; empty = 0 }
      row += piece[0] === 'w' ? piece[1] : piece[1].toLowerCase()
    }
    rows.push(row + (empty || ''))
  }
  return rows.join('/')
}

function read(fen: string) {
  const [, turn, rights, ep, half, full] = fen.trim().split(/\s+/)
  return { grid: unpack(fen.trim()), turn, rights: rights.replace('-', ''), ep, half, full }
}
type Draft = ReturnType<typeof read>
type History = { past: Draft[]; current: Draft; future: Draft[] }
const paletteName: Record<string, string> = { K: 'Король', Q: 'Ферзь', R: 'Ладья', B: 'Слон', N: 'Конь', P: 'Пешка' }

export function EditorPage({ playFrom }: { playFrom: (fen: string) => void }) {
  const seed = useLab(state => state.editorFen || START)
  const positions = useLab(state => state.positions)
  const [history, setHistory] = useState<History>(() => ({ past: [], current: read(seed), future: [] }))
  const [piece, setPiece] = useState('')
  const [source, setSource] = useState('')
  const [input, setInput] = useState('')
  const [name, setName] = useState('')
  const [err, setError] = useState('')
  const [tab, setTab] = useState('position')
  const [flip, turnBoard] = useFlip()
  const { grid, turn, rights, ep, half, full } = history.current
  const fen = pack(grid) + ' ' + turn + ' ' + (rights || '-') + ' ' + (ep || '-') + ' ' + (half || '0') + ' ' + (full || '1')
  const check = useMemo(() => {
    try { validatePosition(fen); return '' } catch (error) { return error instanceof Error ? error.message : String(error) }
  }, [fen])
  function change(patch: Partial<Draft>) {
    setHistory(previous => ({ past: [...previous.past, previous.current].slice(-120), current: { ...previous.current, ...patch }, future: [] }))
    setSource('')
  }
  function undo() {
    setHistory(state => state.past.length ? {
      past: state.past.slice(0, -1), current: state.past.at(-1)!, future: [state.current, ...state.future],
    } : state)
    setSource('')
  }
  function redo() {
    setHistory(state => state.future.length ? {
      past: [...state.past, state.current], current: state.future[0], future: state.future.slice(1),
    } : state)
    setSource('')
  }
  useHotkey('z', undo)
  useHotkey('y', redo)
  function load(value: string) {
    try { validatePosition(value); change(read(value)); setError('') }
    catch (error) { setError(String(error)) }
  }
  function drop(from: string, to: string | null) {
    if (!grid[from] || from === to) return false
    const copy = { ...grid }
    if (to) copy[to] = copy[from]
    delete copy[from]
    change({ grid: copy })
    return true
  }
  function place(at: string, code: string) {
    if (grid[at]?.pieceType !== code) change({ grid: { ...grid, [at]: { pieceType: code } } })
  }
  return <><PageHeader title="Редактор позиций" subtitle="Расстановка, проверка и подготовка вариантов">
    <button className="secondary" onClick={() => load(START)}><RotateCcw size={16} /> Начальная позиция</button>
    <button className="secondary" onClick={() => change({ grid: {}, rights: '', ep: '-', half: '0', full: '1' })}><Eraser size={16} /> Очистить</button>
  </PageHeader>
    <div className="workspace editor-workspace"><div className="board-column editor-board">
      <Board position={grid} flip={flip} rawDrop={drop} placePiece={place} onRightClick={at => drop(at, null)}
        marked={source ? { [source]: { boxShadow: 'inset 0 0 0 3px #ddf18d' } } : {}}
        rawClick={at => {
          if (piece === 'erase') { drop(at, null); return }
          if (piece) { place(at, piece); return }
          if (source && source !== at) drop(source, at)
          else setSource(source === at || !grid[at] ? '' : at)
        }} />
      <div className="editor-palette">
        {(['w', 'b'] as const).map(color => <div key={color} className={'piece-row ' + (color === 'w' ? 'white-tools' : 'black-tools')}
          aria-label={color === 'w' ? 'Белые фигуры' : 'Чёрные фигуры'}>{['K','Q','R','B','N','P'].map(type => {
          const code = color + type
          return <button key={type} draggable title={(color === 'w' ? 'Белые · ' : 'Чёрные · ') + paletteName[type]} className={piece === code ? 'selected' : ''}
            aria-pressed={piece === code} onClick={() => { setPiece(piece === code ? '' : code); setSource('') }} onDragStart={event => {
              event.dataTransfer.setData('application/x-chesslab-piece', code); event.dataTransfer.effectAllowed = 'copy'
            }}><Piece code={code} /></button>
        })}</div>)}
        <button className={piece === 'erase' ? 'selected' : ''} title="Удаление фигур" onClick={() => setPiece(piece === 'erase' ? '' : 'erase')}><Eraser size={17} /></button>
      </div>
      <div className="board-nav"><span className={check ? 'error small' : 'positive small'}>{check ? 'Проверьте позицию' : 'Позиция корректна'}</span>
        <div className="row"><IconButton title="Отменить изменение" action={undo} disabled={!history.past.length}><Undo2 size={16} /></IconButton>
          <IconButton title="Повторить изменение" action={redo} disabled={!history.future.length}><Redo2 size={16} /></IconButton>
          <IconButton title="Перевернуть доску" action={turnBoard}><ArrowDownUp size={17} /></IconButton></div></div>
    </div><SplitGrip />
      <section className="panel stack">
        <div className="workspace-tabs" role="tablist" aria-label="Редактор">
          <button role="tab" aria-selected={tab === 'position'} onClick={() => setTab('position')}>Позиция</button>
          <button role="tab" aria-selected={tab === 'saved'} onClick={() => setTab('saved')}>Сохранённые</button>
        </div>
        {tab === 'position' ? <>
          {!check && <CoachButton context={{ scope: 'editor', label: 'Позиция редактора', start: fen, moves: [] }} text="Обсудить позицию" />}
          <div className="row wrap"><button className="primary" disabled={Boolean(check)} onClick={() => playFrom(fen)}><Play size={15} /> Играть</button>
            <button className="secondary" disabled={Boolean(check)} onClick={() => analyse(fen)}><Activity size={15} /> Анализировать</button></div>
          <div className="row editor-save"><Field label="Имя позиции"><input value={name} maxLength={80} onChange={e => setName(e.target.value)} placeholder="Моя позиция" /></Field>
            <button className="secondary" disabled={Boolean(check)} onClick={() => {
              const state = useLab.getState()
              state.put('positions', { id: crypto.randomUUID(), fen, name: name.trim() || 'Моя позиция', at: Date.now() })
              setName(''); setTab('saved'); state.notify('Позиция сохранена')
            }}><Save size={15} /> Сохранить</button></div>
          <div className="form-grid"><Field label="Ход"><select value={turn} onChange={e => change({ turn: e.target.value })}><option value="w">Белые</option><option value="b">Чёрные</option></select></Field>
            <Field label="Взятие на проходе"><input value={ep} maxLength={2} onChange={e => change({ ep: e.target.value })} placeholder="−" /></Field>
            <Field label="Полуходы"><input type="number" min="0" value={half} onChange={e => change({ half: e.target.value })} /></Field>
            <Field label="Номер хода"><input type="number" min="1" value={full} onChange={e => change({ full: e.target.value })} /></Field></div>
          <div className="form-grid">{[...('KQkq')].map((right, i) => <Toggle key={right} value={rights.includes(right)}
            label={['Белые O-O', 'Белые O-O-O', 'Чёрные O-O', 'Чёрные O-O-O'][i]} onChange={value => change({
              rights: [...('KQkq')].filter(c => c === right ? value : rights.includes(c)).join(''),
            })} />)}</div>
          {check && <p className="error small">{check}</p>}
          <details><summary>Импорт и экспорт FEN</summary><div className="detail-body stack">
            <Field label="Текущий FEN"><textarea className="mono" rows={2} readOnly value={fen} /></Field>
            <div className="row wrap"><button className="text-button" disabled={Boolean(check)} onClick={() => void copyText(fen).catch(e => setError(String(e)))}><Clipboard size={15} /> Копировать</button>
              <button className="text-button" disabled={Boolean(check)} onClick={() => exportFile('chess-lab.fen', fen + '\n')}>Скачать FEN</button></div>
            <Field label="Импорт FEN"><input className="mono" value={input} onChange={e => setInput(e.target.value)} placeholder="Вставьте позицию" /></Field>
            <button className="secondary" disabled={!input.trim()} onClick={() => load(input)}>Загрузить FEN</button>
          </div></details>
          {err && <p className="error">{err}</p>}
        </> :
          positions.length ? positions.map(position => <div className="row between" key={position.id}>
            <button className="text-button" onClick={() => load(position.fen)}>{position.name}</button>
            <IconButton title="Удалить позицию" action={() => useLab.getState().remove('positions', position.id)}><Trash2 size={15} /></IconButton>
          </div>) : <Empty>Сохраните позицию, чтобы вернуться к ней позже.</Empty>}
      </section>
    </div>
  </>
}

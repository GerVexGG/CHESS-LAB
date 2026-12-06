import { useMemo, useState } from 'react'
import { ArrowDownUp, Clipboard, Eraser, Play, RotateCcw, Save, Trash2 } from 'lucide-react'
import type { PositionDataType } from 'react-chessboard'
import { START, validatePosition } from '../core/chess'
import { analyse, copyText, exportFile, useLab } from '../core/store'
import { Board, Empty, Field, IconButton, PageHeader, Piece, Toggle, useFlip } from '../ui/common'

function unpack(fen: string): PositionDataType {
  const grid: PositionDataType = {}
  fen.split(' ')[0].split('/').forEach((row, r) => {
    let col = 0
    for (const c of row) {
      if (/[1-8]/.test(c)) col += Number(c)
      else {
        grid['abcdefgh'[col++] + (8 - r)] = { pieceType: (c === c.toUpperCase() ? 'w' : 'b') + c.toUpperCase() }
      }
    }
  })
  return grid
}

function pack(grid: PositionDataType) {
  const rows: string[] = []
  for (let rank = 8; rank >= 1; rank--) {
    let row = '', empty = 0
    for (const file of 'abcdefgh') {
      const piece = grid[file + rank]?.pieceType
      if (!piece) { empty++; continue }
      if (empty) { row += empty; empty = 0 }
      row += piece[0] === 'w' ? piece[1] : piece[1].toLowerCase()
    }
    rows.push(row + (empty || ''))
  }
  return rows.join('/')
}

export function EditorPage({ playFrom }: { playFrom: (fen: string) => void }) {
  const seed = useLab(state => state.editorFen || START)
  const { positions, put, remove, notify } = useLab()
  const [grid, setGrid] = useState(() => unpack(seed))
  const [piece, setPiece] = useState('')
  const [source, setSource] = useState('')
  const [turn, setTurn] = useState(seed.split(' ')[1])
  const [rights, setRights] = useState(seed.split(' ')[2].replace('-', ''))
  const [ep, setEp] = useState(seed.split(' ')[3])
  const [half, setHalf] = useState(seed.split(' ')[4])
  const [full, setFull] = useState(seed.split(' ')[5])
  const [input, setInput] = useState('')
  const [name, setName] = useState('')
  const [err, setError] = useState('')
  const [flip, turnBoard] = useFlip()
  const fen = pack(grid) + ' ' + turn + ' ' + (rights || '-') + ' ' + (ep || '-') + ' ' + (half || '0') + ' ' + (full || '1')
  const check = useMemo(() => {
    try { validatePosition(fen); return '' } catch (e) { return e instanceof Error ? e.message : String(e) }
  }, [fen])
  function load(value: string) {
    try {
      validatePosition(value)
      const [, active, castling, enPassant, halfmoves, fullmoves] = value.trim().split(/\s+/)
      setGrid(unpack(value.trim())); setTurn(active); setRights(castling.replace('-', '')); setEp(enPassant)
      setHalf(halfmoves); setFull(fullmoves); setError(''); setSource('')
    } catch (e) { setError(String(e)) }
  }
  function drop(from: string, to: string | null) {
    if (!grid[from] || from === to) return false
    setGrid(current => {
      const copy = { ...current }
      if (to) copy[to] = copy[from]
      delete copy[from]
      return copy
    })
    setSource('')
    return true
  }
  return <><PageHeader title="Редактор позиций" subtitle="Расставьте фигуры, сохраните FEN или начните партию">
    <button className="secondary" onClick={() => load(START)}><RotateCcw size={16} /> Начальная позиция</button>
    <button className="secondary" onClick={() => { setGrid({}); setRights(''); setEp('-'); setHalf('0'); setFull('1') }}><Eraser size={16} /> Очистить</button>
  </PageHeader>
    <div className="workspace editor-workspace"><div className="board-column editor-board">
      <Board position={grid} flip={flip} rawDrop={drop} onRightClick={at => drop(at, null)}
        marked={source ? { [source]: { boxShadow: 'inset 0 0 0 3px #ddf18d' } } : {}}
        rawClick={at => {
          if (piece === 'erase') { drop(at, null); return }
          if (piece) { setGrid(current => ({ ...current, [at]: { pieceType: piece } })); return }
          if (source && source !== at) drop(source, at)
          else setSource(source === at || !grid[at] ? '' : at)
        }} />
      <div className="board-nav"><span className="muted small">Правая кнопка удаляет фигуру</span><IconButton title="Перевернуть доску" action={turnBoard}><ArrowDownUp size={17} /></IconButton></div>
      <div className="piece-picker editor-pieces">{['w', 'b'].flatMap(color => ['K', 'Q', 'R', 'B', 'N', 'P'].map(type => color + type)).map(code =>
        <button key={code} className={piece === code ? 'selected' : ''} title={code} onClick={() => { setPiece(piece === code ? '' : code); setSource('') }}><Piece code={code} /></button>)}
        <button className={piece === 'erase' ? 'selected' : ''} title="Удаление фигур" onClick={() => setPiece(piece === 'erase' ? '' : 'erase')}><Eraser size={20} /></button></div>
    </div>
      <section className="panel stack">
        <h2>Параметры позиции</h2>
        <div className="form-grid"><Field label="Ход"><select value={turn} onChange={e => setTurn(e.target.value)}><option value="w">Белые</option><option value="b">Чёрные</option></select></Field>
          <Field label="Взятие на проходе"><input value={ep} maxLength={2} onChange={e => setEp(e.target.value)} placeholder="−" /></Field>
          <Field label="Полуходы"><input type="number" min="0" value={half} onChange={e => setHalf(e.target.value)} /></Field>
          <Field label="Номер хода"><input type="number" min="1" value={full} onChange={e => setFull(e.target.value)} /></Field></div>
        <div className="form-grid">{[...('KQkq')].map((right, i) => <Toggle key={right} value={rights.includes(right)}
          label={['Белые O-O', 'Белые O-O-O', 'Чёрные O-O', 'Чёрные O-O-O'][i]} onChange={value => setRights([...('KQkq')]
            .filter(c => c === right ? value : rights.includes(c)).join(''))} />)}</div>
        <div className="subsection stack"><Field label="Текущий FEN"><textarea className="mono" rows={3} readOnly value={fen} /></Field>
          {check ? <p className="error small">{check}</p> : <p className="positive small">Позиция корректна</p>}
          <div className="row wrap"><button className="text-button" disabled={Boolean(check)} onClick={() => void copyText(fen).catch(e => setError(String(e)))}><Clipboard size={15} /> Копировать</button>
            <button className="text-button" disabled={Boolean(check)} onClick={() => exportFile('chess-lab.fen', fen + '\n')}>Скачать FEN</button></div>
          <Field label="Импорт FEN"><input className="mono" value={input} onChange={e => setInput(e.target.value)} placeholder="Вставьте позицию" /></Field>
          <button className="secondary" disabled={!input.trim()} onClick={() => load(input)}>Загрузить FEN</button></div>
        {err && <p className="error">{err}</p>}
        <Field label="Имя позиции"><input value={name} maxLength={80} onChange={e => setName(e.target.value)} placeholder="Моя позиция" /></Field>
        <button className="secondary" disabled={Boolean(check)} onClick={() => {
          put('positions', { id: crypto.randomUUID(), fen, name: name.trim() || 'Моя позиция', at: Date.now() }); setName(''); notify('Позиция сохранена')
        }}><Save size={15} /> Сохранить</button>
        <div className="row wrap"><button className="secondary" disabled={Boolean(check)} onClick={() => analyse(fen)}>Анализировать</button>
          <button className="primary" disabled={Boolean(check)} onClick={() => playFrom(fen)}><Play size={16} /> Играть</button></div>
      </section>
    </div>
    <section className="panel below stack"><h2>Сохранённые позиции</h2>
      {positions.length ? positions.map(position => <div className="row between" key={position.id}><button className="text-button" onClick={() => load(position.fen)}>{position.name}</button>
        <IconButton title="Удалить позицию" action={() => remove('positions', position.id)}><Trash2 size={15} /></IconButton></div>) : <Empty>Пока нет сохранённых позиций.</Empty>}</section>
  </>
}

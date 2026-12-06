import { cloneElement, isValidElement, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react'
import { Chessboard, type Arrow, type PieceRenderObject, type PositionDataType } from 'react-chessboard'
import { Chess, type Color } from 'chess.js'
import { ArrowDownUp, ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { square } from '../core/chess'
import { useLab } from '../core/store'
import { loadOpenings, loadPuzzles } from '../core/study'
import type { Opening, Puzzle } from '../core/types'

export const en = (language: string, ru: string, english: string) => language === 'en' ? english : ru

export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: string; children?: ReactNode }) {
  return <header className="page-head"><div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>{children && <div className="page-actions">{children}</div>}</header>
}

export function IconButton({ title, action, children, disabled, className = '' }: {
  title: string; action: () => void; children: ReactNode; disabled?: boolean; className?: string
}) {
  return <button type="button" className={'icon-button ' + className} title={title} aria-label={title} onClick={action} disabled={disabled}>{children}</button>
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  const id = useId()
  const named = isValidElement(children) && typeof children.type === 'string' && ['input', 'select', 'textarea'].includes(children.type)
    ? cloneElement(children as ReactElement<{ 'aria-labelledby'?: string }>, { 'aria-labelledby': id }) : children
  return <label className="field"><span id={id}>{label}</span>{named}</label>
}

export function NumberField({ label, value, onChange, min, max, step = 1 }: {
  label: string; value: number; onChange: (n: number) => void; min: number; max: number; step?: number
}) {
  return <Field label={label}><input type="number" min={min} max={max} step={step} value={value}
    onChange={event => onChange(Math.max(min, Math.min(max, Number(event.target.value) || 0)))} /></Field>
}

export function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  return <label className="toggle"><span>{label}</span><input type="checkbox" checked={value} onChange={event => onChange(event.target.checked)} /></label>
}

export function Dialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const surface = useRef<HTMLElement>(null)
  const closeRef = useRef(close)
  closeRef.current = close
  useEffect(() => {
    const parent = document.activeElement instanceof HTMLElement ? document.activeElement : null
    surface.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeRef.current()
      }
      if (event.key !== 'Tab') return
      const controls = [...(surface.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex="0"]') ?? [])]
        .filter(element => element.getClientRects().length)
      const index = controls.findIndex(control => control === document.activeElement)
      if (!controls.length || (event.shiftKey ? index < 1 : index === controls.length - 1 || index < 0)) {
        event.preventDefault()
        ;(event.shiftKey ? controls.at(-1) : controls[0])?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey); parent?.focus() }
  }, [])
  return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
    <section className="modal" ref={surface} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}>
      <header><h2>{title}</h2><IconButton title="Закрыть" action={close}><X size={17} /></IconButton></header>{children}
    </section>
  </div>
}

const pieceSymbols: Record<string, string> = {
  wP: '♙', wN: '♘', wB: '♗', wR: '♖', wQ: '♕', wK: '♔',
  bP: '♟', bN: '♞', bB: '♝', bR: '♜', bQ: '♛', bK: '♚',
}

export function Piece({ code, symbols = false }: { code: string; symbols?: boolean }) {
  return symbols ? <span className={'piece-symbol ' + code[0]}>{pieceSymbols[code]}</span>
    : <img className="piece-img" src={'/pieces/' + code + '.svg'} alt="" draggable={false} />
}

const makePieces = (symbols: boolean): PieceRenderObject =>
  Object.fromEntries(Object.keys(pieceSymbols).map(code => [code, () => <Piece code={code} symbols={symbols} />]))
const pieces = makePieces(false)
const symbols = makePieces(true)

export function Board({ fen, position, flip, last, arrows, marked, playMove, canMove, rawClick, rawDrop, onRightClick, title = 'Шахматная доска' }: {
  fen?: string; position?: PositionDataType; flip?: boolean; last?: string; arrows?: Arrow[]; marked?: Record<string, CSSProperties>;
  playMove?: (uci: string) => boolean; canMove?: boolean; rawClick?: (at: string) => void;
  rawDrop?: (from: string, to: string | null) => boolean; onRightClick?: (at: string) => void; title?: string
}) {
  const [selected, select] = useState('')
  const [promotion, setPromotion] = useState<{ from: string; to: string; side: Color }>()
  const config = useLab(state => state.settings[0])
  const board = useMemo(() => fen ? new Chess(fen) : null, [fen])
  const selectedHere = selected && selected.split(':')[0] === fen ? selected.split(':')[1] : ''
  const legal = board && selectedHere ? board.moves({ square: square(selectedHere), verbose: true }) : []
  const squareStyles: Record<string, CSSProperties> = { ...marked }
  if (last && config.last) for (const key of [last.slice(0, 2), last.slice(2, 4)]) {
    squareStyles[key] = { ...squareStyles[key], backgroundColor: '#bee97395' }
  }
  if (selectedHere) squareStyles[selectedHere] = { ...squareStyles[selectedHere], boxShadow: 'inset 0 0 0 3px #d7ff9e' }
  if (config.legal) for (const move of legal) squareStyles[move.to] = { ...squareStyles[move.to],
    backgroundImage: move.captured ? 'radial-gradient(circle, transparent 58%, #193c2c77 60%)' : 'radial-gradient(circle, #193c2c88 15%, transparent 17%)',
  }
  function move(from: string, to: string) {
    if (!board || !canMove || !playMove || from === to) return false
    const legal = board.moves({ square: square(from), verbose: true }).filter(m => m.to === to)
    if (!legal.length) return false
    if (legal.some(m => m.promotion)) {
      setPromotion({ from, to, side: board.turn() })
      return false
    }
    select('')
    return playMove(from + to)
  }
  return <div className="board-shell" aria-label={title} style={{ '--board-scale': config.boardScale / 100 } as CSSProperties}>
    <div className={'board-surface ' + (config.pieces === 'symbols' ? 'board-symbols' : '')}>
      <Chessboard options={{
        position: position ?? fen, boardOrientation: flip ? 'black' : 'white', pieces: config.pieces === 'symbols' ? symbols : pieces,
        darkSquareStyle: { backgroundColor: config.dark }, lightSquareStyle: { backgroundColor: config.light },
        darkSquareNotationStyle: { color: config.light }, lightSquareNotationStyle: { color: config.dark },
        alphaNotationStyle: { fontFamily: 'IBM Plex Mono', fontSize: '11px', fontWeight: 600 },
        numericNotationStyle: { fontFamily: 'IBM Plex Mono', fontSize: '11px', fontWeight: 600 },
        allowDragging: config.drag && Boolean(rawDrop || canMove), allowDragOffBoard: Boolean(rawDrop),
        canDragPiece: ({ square: at }) => Boolean(rawDrop || (board && at && board.get(square(at))?.color === board.turn())),
        showNotation: config.notation, squareStyles, arrows: arrows ?? [], allowDrawingArrows: !onRightClick,
        showAnimations: config.animation > 0, animationDurationInMs: config.animation,
        onSquareClick: ({ square: at }) => {
          if (rawClick) return rawClick(at)
          if (!canMove || !board) return
          if (selectedHere && move(selectedHere, at)) return
          select(at !== selectedHere && board.get(square(at))?.color === board.turn() ? fen + ':' + at : '')
        },
        onSquareRightClick: ({ square: at }) => onRightClick?.(at),
        onPieceDrop: ({ sourceSquare, targetSquare }) => rawDrop ? rawDrop(sourceSquare, targetSquare)
          : Boolean(targetSquare && move(sourceSquare, targetSquare)),
      }} />
    </div>
    {promotion && <Dialog title="Превращение пешки" close={() => setPromotion(undefined)}>
      <div className="piece-picker">{['Q', 'R', 'B', 'N'].map(piece => <button key={piece}
        title={{ Q: 'Ферзь', R: 'Ладья', B: 'Слон', N: 'Конь' }[piece]} onClick={() => {
          playMove?.(promotion.from + promotion.to + piece.toLowerCase())
          setPromotion(undefined)
          select('')
        }}><Piece code={promotion.side + piece} /></button>)}</div>
    </Dialog>}
  </div>
}

export function BoardNav({ current, last, navigate, flip, children }: {
  current: number; last: number; navigate: (n: number) => void; flip: () => void; children?: ReactNode
}) {
  return <div className="board-nav">
    <span className="mono muted">{current} / {last}</span>
    <div className="row">
      <IconButton title="В начало" action={() => navigate(0)} disabled={!current}><ChevronFirst size={18} /></IconButton>
      <IconButton title="Предыдущий полуход" action={() => navigate(current - 1)} disabled={!current}><ChevronLeft size={18} /></IconButton>
      <IconButton title="Следующий полуход" action={() => navigate(current + 1)} disabled={current >= last}><ChevronRight size={18} /></IconButton>
      <IconButton title="В конец" action={() => navigate(last)} disabled={current >= last}><ChevronLast size={18} /></IconButton>
    </div>
    <div className="row">{children}<IconButton title="Перевернуть доску" action={flip}><ArrowDownUp size={17} /></IconButton></div>
  </div>
}

export function useFlip(initial = false) {
  const [flip, set] = useState(initial)
  const key = useLab(state => state.settings[0].keys.flip)
  useHotkey(key, () => set(value => !value))
  return [flip, () => set(value => !value)] as const
}

export function useHotkey(key: string, callback: () => void) {
  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey ||
        (event.target as HTMLElement | null)?.closest('input, textarea, select, button, [contenteditable]')) return
      if (event.key.toLowerCase() === key.toLowerCase()) {
        event.preventDefault()
        callback()
      }
    }
    window.addEventListener('keydown', listen)
    return () => window.removeEventListener('keydown', listen)
  }, [key, callback])
}

export function useCorpus(kind: 'openings'): { data: Opening[]; error: string }
export function useCorpus(kind: 'puzzles'): { data: Puzzle[]; error: string }
export function useCorpus(kind: 'openings' | 'puzzles') {
  const custom = useLab(state => state.customOpenings)
  const [data, set] = useState<Opening[] | Puzzle[]>([])
  const [error, fail] = useState('')
  useEffect(() => {
    let active = true
    const task = kind === 'openings' ? loadOpenings() : loadPuzzles()
    void task.then(rows => { if (active) set(rows) }).catch(err => { if (active) fail(String(err)) })
    return () => { active = false }
  }, [kind])
  const combined = useMemo(() => kind === 'openings' && custom.length ? [...data, ...custom] : data, [data, custom, kind])
  return { data: combined, error }
}

export function useFile(accept: string, action: (text: string) => void) {
  return () => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.onchange = () => {
      const file = input.files?.[0]
      if (file) void file.text().then(action).catch(error => useLab.getState().notify(String(error), 'error'))
    }
    input.click()
  }
}

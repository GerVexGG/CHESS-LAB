import { cloneElement, isValidElement, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react'
import { Chessboard, type Arrow, type PieceRenderObject, type PositionDataType } from 'react-chessboard'
import { Chess, type Color } from 'chess.js'
import { createPortal } from 'react-dom'
import { ArrowDownUp, ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { square } from '../core/chess'
import { analyse, copyText, useLab } from '../core/store'
import { boardThemes, pieceSets } from './appearance'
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
  const [closing, setClosing] = useState(false)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const dismiss = () => {
    if (closeTimer.current) return
    const motion = useLab.getState().settings[0].look.motion
    if (!motion || matchMedia('(prefers-reduced-motion: reduce)').matches) { closeRef.current(); return }
    setClosing(true)
    closeTimer.current = setTimeout(() => closeRef.current(), 135 * motion / 100)
  }
  useEffect(() => {
    const parent = document.activeElement instanceof HTMLElement ? document.activeElement : null
    ;(surface.current?.querySelector<HTMLElement>('[data-initial-focus]') ?? surface.current)?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        dismiss()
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
    return () => { window.removeEventListener('keydown', onKey); clearTimeout(closeTimer.current); parent?.focus() }
  }, [])
  return <div className={'modal-backdrop' + (closing ? ' closing' : '')} onMouseDown={e => { if (e.target === e.currentTarget) dismiss() }}>
    <section className="modal" ref={surface} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}>
      <header><h2>{title}</h2><IconButton title="Закрыть" action={dismiss}><X size={17} /></IconButton></header>{children}
    </section>
  </div>
}

const pieceSymbols: Record<string, string> = {
  wP: '♙', wN: '♘', wB: '♗', wR: '♖', wQ: '♕', wK: '♔',
  bP: '♟', bN: '♞', bB: '♝', bR: '♜', bQ: '♛', bK: '♚',
}

export function Piece({ code, set }: { code: string; set?: string }) {
  const saved = useLab(state => state.settings[0])
  const themes = useLab(state => state.themes)
  const theme = set ?? saved.pieces
  if (theme === 'symbols') return <span className={'piece-symbol ' + code[0]}>{pieceSymbols[code]}</span>
  if (theme !== 'custom' && !pieceSets.includes(theme as typeof pieceSets[number])) {
    // Произвольный id — пользовательский набор фигур.
    const src = themes.find(row => row.id === theme)?.pieces?.[code]
    return src ? <img className="piece-img" src={src} alt="" draggable={false} /> : <span className={'piece-symbol ' + code[0]}>{pieceSymbols[code]}</span>
  }
  if (theme === 'custom') {
    const src = themes.find(row => row.id === saved.customPieces)?.pieces?.[code]
    return src ? <img className="piece-img" src={src} alt="" draggable={false} /> : <span className={'piece-symbol ' + code[0]}>{pieceSymbols[code]}</span>
  }
  return <img className="piece-img" src={'/pieces/' + theme + '/' + code + '.svg'} alt="" draggable={false} />
}

const pieces: PieceRenderObject = Object.fromEntries(Object.keys(pieceSymbols).map(code => [code, () => <Piece code={code} />]))

export function Board({ fen, position, flip, last, arrows, marked, playMove, canMove, rawClick, rawDrop, onRightClick, placePiece, pgn, mini = false, capture = false, title = 'Шахматная доска' }: {
  fen?: string; position?: PositionDataType; flip?: boolean; last?: string; arrows?: Arrow[]; marked?: Record<string, CSSProperties>;
  playMove?: (uci: string) => boolean; canMove?: boolean; rawClick?: (at: string) => void;
  rawDrop?: (from: string, to: string | null) => boolean; onRightClick?: (at: string) => void; title?: string; mini?: boolean; capture?: boolean
  placePiece?: (square: string, code: string) => void; pgn?: () => string
}) {
  const [selected, select] = useState('')
  const [promotion, setPromotion] = useState<{ from: string; to: string; side: Color }>()
  const config = useLab(state => state.settings[0])
  const customBoard = useLab(state => state.themes.find(theme => theme.id === state.settings[0].customBoard))
  const id = useId()
  const [marks, setMarks] = useState<{ fen?: string; squares: Record<string, string> }>({ squares: {} })
  const [context, setContext] = useState<{ x: number; y: number; at: string }>()
  const surface = useRef<HTMLDivElement>(null)
  const beforeFlip = useRef(flip)
  const motion = config.look.motion / 100
  useEffect(() => {
    if (!context) return
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setContext(undefined) }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [context])
  useEffect(() => {
    const changed = beforeFlip.current !== flip
    beforeFlip.current = flip
    if (changed && motion && !mini && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      surface.current?.animate([{ opacity: .65, transform: 'scale(.982) rotateY(5deg)' }, { opacity: 1, transform: 'scale(1) rotateY(0)' }],
        { duration: 170 * motion, easing: 'ease-out' })
    }
  }, [flip, motion, mini])
  const board = useMemo(() => fen ? new Chess(fen) : null, [fen])
  const customFull = customBoard?.board?.full
  const customLight = customBoard?.board?.light
  const customDark = customBoard?.board?.dark
  const darkSquareStyle: CSSProperties = customDark
    ? { backgroundColor: 'transparent', backgroundImage: 'url("' + customDark + '")', backgroundSize: '100% 100%' }
    : customFull ? { backgroundColor: 'transparent' } : { backgroundColor: config.dark }
  const lightSquareStyle: CSSProperties = customLight
    ? { backgroundColor: 'transparent', backgroundImage: 'url("' + customLight + '")', backgroundSize: '100% 100%' }
    : customFull ? { backgroundColor: 'transparent' } : { backgroundColor: config.light }
  const selectedHere = selected && selected.split(':')[0] === fen ? selected.split(':')[1] : ''
  const legal = board && selectedHere ? board.moves({ square: square(selectedHere), verbose: true }) : []
  const squareStyles: Record<string, CSSProperties> = { ...marked }
  if (marks.fen === fen) for (const [at, color] of Object.entries(marks.squares)) {
    squareStyles[at] = { ...squareStyles[at], boxShadow: 'inset 0 0 0 3px ' + color, backgroundImage: 'linear-gradient(' + color + '4a,' + color + '4a)' }
  }
  if (last && config.last) for (const key of [last.slice(0, 2), last.slice(2, 4)]) {
    squareStyles[key] = { ...squareStyles[key], backgroundImage: 'linear-gradient(#b6f75a62,#70dfb14c)' }
  }
  const king = board?.inCheck() ? board.findPiece({ type: 'k', color: board.turn() })[0] : undefined
  if (king) squareStyles[king] = { ...squareStyles[king], backgroundImage: 'radial-gradient(#ef6674bb, #d32a5355)' }
  if (selectedHere) squareStyles[selectedHere] = { ...squareStyles[selectedHere], boxShadow: 'inset 0 0 0 3px #65f6d3' }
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
  return <div className={'board-shell' + (mini ? ' mini-board' : '')} aria-label={title} style={{ '--board-scale': config.boardScale / 100 } as CSSProperties}>
    <div ref={surface} className={'board-surface ' + (config.pieces === 'symbols' ? 'board-symbols' : '')}
      data-board-theme={customBoard ? 'Custom' : boardThemes.find(([, light, dark]) => light === config.light && dark === config.dark)?.[0] ?? 'Custom'}
      onContextMenuCapture={event => {
        const at = (event.target as HTMLElement).closest<HTMLElement>('[data-square]')?.dataset.square
        if (!at || mini || onRightClick || !event.altKey) return
        event.preventDefault(); event.stopPropagation()
        setContext({ at, x: Math.min(event.clientX, innerWidth - 220), y: Math.max(5, Math.min(event.clientY, innerHeight - 260)) })
      }}
      onDragOver={event => { if (placePiece && event.dataTransfer.types.includes('application/x-chesslab-piece')) event.preventDefault() }}
      onDrop={event => {
        if (!placePiece) return
        const at = (event.target as HTMLElement).closest<HTMLElement>('[data-square]')?.dataset.square
        const code = event.dataTransfer.getData('application/x-chesslab-piece')
        if (at && /^[wb][KQRBNP]$/.test(code)) { event.preventDefault(); placePiece(at, code) }
      }}>
      {customFull && <div className="board-custom-bg" aria-hidden="true" style={{
        backgroundImage: 'url("' + customFull + '")', backgroundSize: '100% 100%', backgroundRepeat: 'no-repeat',
        transform: flip ? 'scaleX(-1)' : undefined,
      }} />}
      <div className="board-custom-board">
      <Chessboard options={{
        id, position: position ?? fen, boardOrientation: flip ? 'black' : 'white', pieces,
        darkSquareStyle, lightSquareStyle,
        darkSquareNotationStyle: { color: config.light }, lightSquareNotationStyle: { color: config.dark },
        alphaNotationStyle: { fontFamily: 'IBM Plex Mono', fontSize: '11px', fontWeight: 600 },
        numericNotationStyle: { fontFamily: 'IBM Plex Mono', fontSize: '11px', fontWeight: 600 },
        allowDragging: config.drag && Boolean(rawDrop || canMove), allowDragOffBoard: Boolean(rawDrop),
        canDragPiece: ({ square: at }) => Boolean(rawDrop || (board && at && board.get(square(at))?.color === board.turn())),
        showNotation: config.notation && !mini, squareStyles, arrows: arrows ?? [], allowDrawingArrows: !onRightClick && !mini,
        showAnimations: config.animation > 0 && motion > 0 && !matchMedia('(prefers-reduced-motion: reduce)').matches, animationDurationInMs: config.animation * motion,
        onSquareClick: ({ square: at }) => {
          if (rawClick) return rawClick(at)
          if (!canMove || !board) return
          if (selectedHere && move(selectedHere, at)) return
          select(at !== selectedHere && board.get(square(at))?.color === board.turn() ? fen + ':' + at : '')
        },
        onSquareRightClick: ({ square: at }) => {
          if (onRightClick) { onRightClick(at); return }
          if (mini) return
          setMarks(previous => {
            const squares = previous.fen === fen ? { ...previous.squares } : {}
            if (squares[at]) delete squares[at]; else squares[at] = '#55d9b4'
            return { fen, squares }
          })
        },
        onPieceDrop: ({ sourceSquare, targetSquare }) => rawDrop ? rawDrop(sourceSquare, targetSquare)
          : Boolean(targetSquare && move(sourceSquare, targetSquare)),
      }} />
      </div>
      {capture && last && <span key={fen} className="capture-flash" aria-hidden="true" style={{
        left: ((flip ? 7 - 'abcdefgh'.indexOf(last[2]) : 'abcdefgh'.indexOf(last[2])) * 12.5) + '%',
        top: ((flip ? Number(last[3]) - 1 : 8 - Number(last[3])) * 12.5) + '%',
      }} />}
    </div>
    {context && createPortal(<>
      <div className="archive-menu-dismiss" onClick={() => setContext(undefined)} />
      <div className="archive-menu panel" style={{ left: context.x, top: context.y }} aria-label="Действия с позицией">
        {['#55d9b4', '#ed7783', '#c09bed', '#edc665'].map((color, i) => <button key={color} onClick={() => {
          setMarks(previous => ({ fen, squares: { ...(previous.fen === fen ? previous.squares : {}), [context.at]: color } }))
          setContext(undefined)
        }}><span className="board-color-dot" style={{ backgroundColor: color }} />{['Бирюзовая отметка', 'Красная отметка', 'Фиолетовая отметка', 'Жёлтая отметка'][i]}</button>)}
        {fen && <><button onClick={() => { void copyText(fen).catch(error => useLab.getState().notify(String(error), 'error')); setContext(undefined) }}>Копировать FEN</button>
          <button onClick={() => { analyse(fen); setContext(undefined) }}>Анализ в новой вкладке</button></>}
        {pgn && <button onClick={() => {
          void copyText(pgn()).catch(error => useLab.getState().notify(String(error), 'error')); setContext(undefined)
        }}>Копировать PGN</button>}
        <button onClick={() => {
          const current = boardThemes.findIndex(([, light, dark]) => light === config.light && dark === config.dark)
          const [, light, dark] = boardThemes[(current + 1) % boardThemes.length]
          useLab.getState().patchSettings({ light, dark, customBoard: '' })
          setContext(undefined)
        }}>Следующая тема доски</button>
      </div>
    </>, document.querySelector('.app') ?? document.body)}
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

export function EvaluationRail({ value, label, flip, visible = true }: { value?: number; label: string; flip?: boolean; visible?: boolean }) {
  const percent = value === undefined ? 50 : Math.max(4, Math.min(96, 50 + value / 11))
  return <div className={'eval-rail' + (flip ? ' reversed' : '') + (visible ? '' : ' hidden-eval')} aria-label="Оценка позиции">
    <span className="mono">{label}</span><div className="eval-track"><i style={{ height: percent + '%' }} /></div>
  </div>
}

export function PositionThumbnail({ fen }: { fen: string }) {
  const cells = useMemo(() => new Chess(fen).board().flat(), [fen])
  const { light, dark, customBoard } = useLab(state => state.settings[0])
  const theme = useLab(state => state.themes.find(row => row.id === customBoard))
  const full = theme?.board?.full
  const lightTex = theme?.board?.light
  const darkTex = theme?.board?.dark
  return <div className="position-thumbnail" aria-hidden="true" style={full ? { backgroundImage: 'url("' + full + '")', backgroundSize: 'cover' } : undefined}>{cells.map((piece, i) => {
    const darkCell = (i + Math.floor(i / 8)) % 2 === 1
    const texture = darkCell ? darkTex : lightTex
    const style: CSSProperties = full ? { background: 'transparent' }
      : texture ? { backgroundImage: 'url("' + texture + '")', backgroundSize: '100% 100%' }
      : { background: darkCell ? dark : light }
    return <span key={i} style={style}>{piece && <Piece code={piece.color + piece.type.toUpperCase()} />}</span>
  })}</div>
}

export function AnimatedNumber({ value }: { value: number }) {
  const motion = useLab(state => state.settings[0].look.motion)
  const [number, set] = useState(value)
  const current = useRef(value)
  useEffect(() => {
    const from = current.current
    if (from === value) return
    if (!motion || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      current.current = value
      set(value)
      return
    }
    const start = performance.now()
    let frame: number
    const move = (time: number) => {
      const t = Math.min(1, (time - start) / (155 * motion / 100))
      current.current = Math.round(from + (value - from) * (1 - (1 - t) ** 3))
      set(current.current)
      if (t < 1) frame = requestAnimationFrame(move)
    }
    frame = requestAnimationFrame(move)
    return () => cancelAnimationFrame(frame)
  }, [value, motion])
  return <>{number}</>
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
      const target = event.target as HTMLElement | null
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey ||
        target?.closest('input, textarea, select, [contenteditable]') || (event.key === ' ' && target?.closest('button'))) return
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

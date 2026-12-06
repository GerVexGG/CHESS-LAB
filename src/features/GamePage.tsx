import { useEffect, useMemo, useState } from 'react'
import { Chess, type Color } from 'chess.js'
import { Activity, ArrowDownUp, BrainCircuit, ChevronRight, CircleDot, Clock3, Flame, Flag, GitBranch, Lightbulb, Maximize, Pause, Play, Plus, Redo2, RotateCcw, Shield, Shuffle, Swords, Target, Undo2, Upload, Zap } from 'lucide-react'
import { analyse, exportFile, useLab, copyText } from '../core/store'
import { clockAt, formatClock, gameBoard, gamePgn, moveGame, newGame, pause, profiles, stepGame } from '../core/game'
import { claimReason, intendedDraws, opposite, play, sideName, START, values, variation } from '../core/chess'
import { displayScore, engineSearch, score, stopEngine } from '../core/engine'
import { interruptGame, moveEngineNow } from '../core/game-runtime'
import { archiveFuture, engineFor, engineOwnsTurn, forkGame } from '../core/workbench'
import type { EngineId, EngineResult, Game, GameConfig, Guide, PlayMode, Style } from '../core/types'
import { Board, BoardNav, Dialog, EvaluationRail, Field, IconButton, NumberField, PageHeader, Piece, Toggle, useFlip, useHotkey } from '../ui/common'
import { moveCue, sound } from '../ui/sound'
import { SplitGrip } from '../ui/SplitGrip'

const styleLabels: Record<keyof Style, string> = {
  aggression: 'Агрессивность', exchange: 'Размены', sacrifice: 'Жертвы', openness: 'Открытая позиция',
  risk: 'Риск', mistakes: 'Частота ошибок', speed: 'Скорость решения',
}
export const guideLabels: Record<keyof Guide, string> = {
  enabled: 'Учебный режим', best: 'Лучший ход', candidates: 'Сильные ходы', arrows: 'Стрелки на доске',
  attacked: 'Атакованные фигуры', undefended: 'Незащищённые фигуры', blunder: 'Грубые ошибки',
  material: 'Потеря материала', evaluation: 'Оценка позиции', threats: 'Угрозы соперника',
  explanation: 'Объяснение хода', preview: 'Предварительная оценка хода', variations: 'Продолжения',
}
const engineName = (id: string) => id === 'maia' ? 'Maia Chess' : 'Stockfish 19'
const characters = [
  [CircleDot, 'Первые шаги'], [Target, 'Простые планы'], [Flame, 'Инициатива и атака'],
  [Zap, 'Острые комбинации'], [Flag, 'Долгосрочный план'], [Shield, 'Устойчивость и размены'],
  [Swords, 'Активность за материал'], [RotateCcw, 'Сбалансированная игра'], [BrainCircuit, 'Точные решения'], [Activity, 'Полная сила расчёта'],
] as const

export function GameSetup({ close, initialFen, editing }: { close: () => void; initialFen?: string; editing?: Game }) {
  const saved = useLab(state => state.settings[0].game)
  const engines = useLab(state => state.engines)
  const [config, set] = useState(editing?.config ?? saved)
  const [control, setControl] = useState<PlayMode>(editing?.mode ?? 'versus')
  const [color, setColor] = useState<Color | 'random'>((editing?.config ?? saved).player)
  const [fen, setFen] = useState(initialFen === START ? '' : initialFen ?? '')
  const [error, fail] = useState('')
  const available = (engine: EngineId) => engines[engine === 'maia' ? 1 : 0]
  const canStart = control === 'manual' || available(config.engine) &&
    (control !== 'engines' || available(config.blackEngine ?? config.engine))
  const patch = <K extends keyof GameConfig>(key: K, value: GameConfig[K]) => set(current => ({ ...current, [key]: value }))
  function start() {
    try {
      const setup = { ...config, player: color === 'random' ? Math.random() < 0.5 ? 'w' as const : 'b' as const : color,
        elo: config.engine === 'maia' ? Math.min(1900, Math.max(1100, 1100 + Math.round((config.elo - 1100) / 200) * 200)) : config.elo,
        max: config.engine === 'stockfish' && config.max }
      const state = useLab.getState()
      if (!canStart) return
      if (editing) {
        const current = state.games.find(row => row.id === editing.id)
        if (!current || current.outcome) throw new Error('Эта партия уже завершена.')
        interruptGame(current.id)
        state.updateGame({ ...pause(current), config: { ...setup, minutes: current.config.minutes, increment: current.config.increment },
          mode: control, manualTurn: false, unrated: true })
        close()
        return
      }
      const game = newGame(setup, fen.trim() || START)
      if (game.outcome) throw new Error('В этой позиции партия уже окончена.')
      state.patchSettings({ game: setup })
      state.runGame({ ...game, mode: control, unrated: control !== 'versus' || undefined, paused: false, anchor: Date.now() })
      sound('start')
      close()
    } catch (error) { fail(String(error)) }
  }
  return <Dialog title={editing ? 'Настройки соперника' : 'Новая партия'} close={close}>
    <div className="modal-body setup-body stack">
      <Field label="Управление сторонами"><select value={control} onChange={event => setControl(event.target.value as PlayMode)}>
        <option value="versus">Вы против движка</option><option value="manual">За обе стороны вручную</option><option value="engines">Движок против движка</option>
      </select></Field>
      <div className="setup-split">
        <section className="stack"><h3>{control === 'engines' ? 'Движок за белых' : 'Соперник'}</h3><div className="opponents">
          {(['stockfish', 'maia'] as const).map(id => <button className={'opponent-card ' + id} key={id} aria-pressed={config.engine === id}
            onClick={() => patch('engine', id)}><img src={'/brand/' + id + '.svg'} alt="" /><strong>{engineName(id)}</strong>
            <small>{id === 'stockfish' ? 'Глубокий расчёт' : 'Человеческий стиль'}</small></button>)}
        </div></section>
        <section className="stack"><h3>{config.engine === 'maia' ? 'Модель Maia' : 'Сложность'}</h3>
          {config.engine === 'maia' ? <div className="segmented">{[1100, 1300, 1500, 1700, 1900].map(r =>
            <button className={Math.min(1900, Math.max(1100, 1100 + Math.round((config.elo - 1100) / 200) * 200)) === r ? 'selected' : ''}
              key={r} onClick={() => patch('elo', r)}>{r}</button>)}</div> :
            <>
              <Field label={config.max ? 'Максимальная сила' : 'Приблизительный Elo · ' + config.elo}><input type="range" min={900} max={3190}
                value={config.elo} onChange={e => set({ ...config, elo: Number(e.target.value), max: false, profile: config.max ? 'Универсальный игрок' : config.profile })} /></Field>
              <div className="segmented">{[900, 1400, 1800, 2300, 3000].map(r => <button key={r} className={config.elo === r && !config.max ? 'selected' : ''}
                onClick={() => set({ ...config, elo: r, max: false, profile: config.max ? 'Универсальный игрок' : config.profile })}>{r}</button>)}</div>
              {!config.max && <NumberField label="Точный ввод Elo" value={config.elo} min={900} max={3190} onChange={v => patch('elo', v)} />}
            </>}
        </section>
      </div>
      {control === 'engines' && <Field label="Движок за чёрных"><select value={config.blackEngine ?? config.engine}
        onChange={e => patch('blackEngine', e.target.value as EngineId)}>
        <option value="stockfish">Stockfish 19</option><option value="maia">Maia Chess</option>
      </select></Field>}
      {config.engine === 'stockfish' && <section className="stack"><h3>Характер соперника</h3><div className="styles-picker">
        {Object.keys(profiles).map((profile, i) => {
          const [Icon, purpose] = characters[i]
          return <button title={purpose} aria-pressed={config.profile === profile} key={profile} onClick={() =>
            set({ ...config, ...profiles[profile], profile, max: profile === 'Максимальная сила' })}><Icon size={17} /><span>{profile}</span></button>
        })}</div><small className="muted">{characters[Object.keys(profiles).indexOf(config.profile)]?.[1]}</small></section>}
      <div className="setup-split"><section className="stack"><h3>{control === 'versus' ? 'Ваш цвет' : 'Ориентация доски'}</h3><div className="color-picker">
        {(['w', 'b', 'random'] as const).map(id => <button key={id} aria-pressed={color === id} onClick={() => setColor(id)}>
          {id === 'random' ? <Shuffle size={20} /> : <Piece code={id + 'K'} />}{id === 'random' ? 'Случайный' : sideName(id)}</button>)}</div></section>
        <section className="stack"><h3>Контроль времени</h3><div className="segmented time-presets">
          {[[0, 0, 'Без времени'], [3, 2, '3 + 2'], [10, 5, '10 + 5'], [15, 10, '15 + 10']].map(([minutes, increment, label]) =>
            <button className={config.minutes === minutes && config.increment === increment ? 'selected' : ''} key={label}
              onClick={() => set({ ...config, minutes: Number(minutes), increment: Number(increment) })}><Clock3 size={13} />{label}</button>)}
        </div></section></div>
      <details><summary>Свой контроль времени</summary><div className="form-grid detail-body">
        <NumberField label="Минуты на сторону" value={config.minutes} min={0} max={180} onChange={v => patch('minutes', v)} />
        <NumberField label="Добавление, сек." value={config.increment} min={0} max={120} onChange={v => patch('increment', v)} />
      </div></details>
      {config.engine === 'stockfish' && <details><summary>Параметры расчёта и стиль</summary>
        <div className="stack detail-body">
          <div className="form-grid">
            <NumberField label="Глубина" value={config.depth} min={1} max={35} onChange={v => patch('depth', v)} />
            <NumberField label="Обдумывание, мс" value={config.think} min={40} max={30000} step={50} onChange={v => patch('think', v)} />
            <NumberField label="Потоки" value={config.threads} min={1} max={8} onChange={v => patch('threads', v)} />
            <NumberField label="Память, МБ" value={config.hash} min={16} max={256} onChange={v => patch('hash', v)} />
          </div>
          {!config.max && <>
            <Field label="Дебютный репертуар"><select value={config.repertoire} onChange={e => patch('repertoire', e.target.value)}>
              <option value="any">Любой</option><option value="italian">Итальянская партия</option>
              <option value="queen">Ферзевый гамбит</option><option value="sicilian">Сицилианская защита</option>
            </select></Field>
            {Object.entries(styleLabels).map(([key, label]) => {
              const name = key as keyof Style
              return <Field key={key} label={label + ' · ' + config.style[name]}><input type="range" min={0} max={100}
                value={config.style[name]} onChange={e => patch('style', { ...config.style, [name]: Number(e.target.value) })} /></Field>
            })}
          </>}
        </div>
      </details>}
      {!editing && <details open={Boolean(initialFen && initialFen !== START) || undefined}><summary>Позиция FEN</summary>
        <input className="detail-body mono" value={fen} placeholder="Начальная позиция" onChange={e => setFen(e.target.value)} />
      </details>}
      <p className="muted small">{config.engine === 'maia' ? 'Maia выбирает ход по политике локальной модели LCZero. Число обозначает обучающую выборку.' : 'Elo и характер приблизительные. Максимальная сила отключает стилизацию и репертуар.'}</p>
    </div>
    <footer className="setup-footer">
      <div><strong>{control === 'manual' ? 'Ручная партия' : control === 'engines' ? engineName(config.engine) + ' · ' + engineName(config.blackEngine ?? config.engine) : engineName(config.engine)}</strong><small>{config.minutes ? config.minutes + ' + ' + config.increment : 'Без времени'}</small></div>
      {!canStart && <p className="error small">Движок недоступен. Проверьте файлы приложения.</p>}
      {error && <p className="error small" role="alert">{error}</p>}
      <button className="primary" disabled={!canStart} onClick={start}><Play size={16} /> {editing ? 'Применить и поставить на паузу' : 'Начать партию'}</button>
    </footer>
  </Dialog>
}

const finishText = (game: Game) => {
  if (!game.outcome) return ''
  if (!game.outcome.winner) return game.outcome.reason === 'Партия прервана' ? 'Партия прервана' : 'Ничья'
  if (game.mode === 'manual' || game.mode === 'engines') return game.outcome.winner === 'w' ? 'Победа белых' : 'Победа чёрных'
  return game.outcome.winner === game.config.player ? 'Победа' : 'Поражение'
}

function DuelClock({ game, color, turn }: { game: Game; color: Color; turn: Color }) {
  const [now, tick] = useState(Date.now)
  const running = color === turn && game.anchor !== null && !game.outcome
  useEffect(() => {
    if (!running || !game.config.minutes) return
    tick(Date.now())
    const timer = setInterval(() => tick(Date.now()), 180)
    return () => clearInterval(timer)
  }, [running, game.anchor, game.config.minutes])
  const remaining = clockAt(game, turn, now)[color]
  return <time className={'mono clock-face' + (remaining < 30_000 ? ' low' : '')}>{formatClock(remaining)}</time>
}

type GameLayout = { openSetup: (fen?: string) => void; focus: boolean; concentrate: () => void }

export function GamePage({ openSetup, focus, concentrate }: GameLayout) {
  const active = useLab(state => state.active)
  const game = useLab(state => state.games.find(item => item.id === active))
  return game ? <GameRoom key={game.id} game={game} openSetup={openSetup} focus={focus} concentrate={concentrate} /> :
    <><PageHeader title="Игра против движка" subtitle="Stockfish и Maia на вашем компьютере"><button className="primary" onClick={() => openSetup()}><Plus size={17} /> Новая партия</button></PageHeader>
      <div className="workspace"><div className="board-column"><Board fen={START} /></div><div className="panel stack">
        <h2>Первая партия</h2><p className="muted">Выберите движок, цвет и контроль времени.</p>
        <button className="primary" onClick={() => openSetup()}><Play size={17} /> Настроить партию</button>
        <button className="secondary" onClick={() => useLab.getState().go('import')}><Upload size={16} /> Импорт PGN</button>
      </div></div></>
}

function GameRoom({ game, openSetup, focus, concentrate }: GameLayout & { game: Game }) {
  const update = useLab(state => state.updateGame)
  const settings = useLab(state => state.settings[0])
  const guide = game.guide ?? settings.guide
  const board = useMemo(() => gameBoard(game), [game.plies, game.fen])
  const [flip, turnBoard] = useFlip(game.config.player === 'b')
  const at = game.viewPly ?? null
  const [error, fail] = useState('')
  const [live, setLive] = useState<EngineResult>()
  const [threat, setThreat] = useState('')
  const [hint, setHint] = useState(false)
  const [pending, setPending] = useState('')
  const [warning, setWarning] = useState<{ uci: string; text: string }>()
  const [confirm, setConfirm] = useState<'resign' | 'restart' | 'side'>()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [oldLine, setOldLine] = useState<string>()
  const [clockJump, setClockJump] = useState(2)
  const [branching, setBranching] = useState(false)
  const showPanel = game.panel ?? settings.showPanel
  const [mode, setMode] = useState('classic')
  const [tab, setTab] = useState('moves')
  useEffect(() => {
    if (game.outcome) sound(game.outcome.winner ? game.outcome.winner === game.config.player ? 'win' : 'loss' : 'end')
  }, [game.outcome])
  const drawMoves = useMemo(() => !game.outcome && board.turn() === game.config.player && !claimReason(board) ?
    intendedDraws(board) : [], [board, game.outcome, game.config.player])
  const current = Math.min(at ?? game.plies.length, game.plies.length)
  const last = game.plies.length
  const history = board.history({ verbose: true })
  const fen = current === last ? board.fen() : current ? history[current - 1].after : game.fen
  const canPlay = !game.paused && !game.outcome && current === last && !engineOwnsTurn(game)
  const analyseCurrent = () => analyse(game.fen, game.plies.map(p => p.uci), current, game.id)
  const getGame = () => useLab.getState().games.find(item => item.id === game.id)
  function setAt(ply: number | null) {
    const stored = getGame()
    if (stored && stored.viewPly !== ply) update({ ...stored, viewPly: ply })
  }
  function step(direction: -1 | 1, amount: number) {
    interruptGame(game.id)
    update(stepGame(game, direction, Date.now(), amount))
  }
  function openBranch(resume = false) {
    const branch = forkGame(game, current, 'Ветка · полуход ' + current, guide)
    useLab.getState().runGame(resume && !branch.outcome ? { ...branch, paused: false, anchor: Date.now() } : branch)
  }
  function pauseToggle() {
    if (game.outcome) return
    fail('')
    const time = Date.now()
    if (!game.paused) interruptGame(game.id)
    update({ ...(game.paused ? { ...game, paused: false, anchor: time } : pause(game, time)), viewPly: null })
  }
  useHotkey(settings.keys.pause, pauseToggle)
  useHotkey('ArrowLeft', () => setAt(Math.max(0, current - 1)))
  useHotkey('ArrowRight', () => setAt(current + 1 >= last ? null : current + 1))
  useEffect(() => {
    setLive(undefined)
    setThreat('')
    setHint(false)
    setWarning(undefined)
    if (!guide.enabled || !canPlay) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const needsEvaluation = guide.evaluation || guide.arrows || guide.variations || guide.candidates || guide.explanation || guide.threats
    if (needsEvaluation) timer = setTimeout(() => {
      void engineSearch('coach', { fen: game.fen, moves: game.plies.map(p => p.uci), timeMs: 220, multiPv: guide.candidates ? 3 : 1 })
        .then(result => { if (active) setLive(result) }).catch(err => { if (active && String(err) !== 'cancelled') fail(String(err)) })
    }, 180)
    return () => { active = false; clearTimeout(timer); stopEngine('coach') }
  }, [fen, canPlay, guide, game.fen])
  useEffect(() => {
    if (!live || !guide.enabled || !guide.threats || !canPlay || board.inCheck()) return
    const parts = board.fen().split(' ')
    parts[1] = opposite(board.turn())
    parts[3] = '-'
    let active = true
    void engineSearch('coach', { fen: parts.join(' '), timeMs: 160, multiPv: 1 }).then(result => {
      if (active && result.bestMove) setThreat(variation(parts.join(' '), [result.bestMove])[0] ?? '')
    }).catch(() => undefined)
    return () => { active = false }
  }, [live, canPlay, guide])

  function commit(uci: string, resolveFuture = false) {
    const currentGame = getGame()
    const state = useLab.getState()
    if (state.route !== 'game' || state.active !== game.id || !currentGame || engineOwnsTurn(currentGame) ||
      currentGame.plies !== game.plies || currentGame.anchor !== game.anchor) return false
    if (currentGame.future.length && !resolveFuture) { setOldLine(uci); return false }
    const next = moveGame(currentGame, uci, Date.now(), currentGame.manualTurn ? 'override' : 'player')
    if (next === currentGame) return false
    update(next)
    if (next.plies.length > currentGame.plies.length) sound(moveCue(gameBoard(next).history({ verbose: true }).at(-1)))
    return true
  }

  function onMove(uci: string) {
    if (!canPlay || pending) return false
    if (!guide.enabled || !guide.preview && !guide.blunder && !guide.material) return commit(uci)
    const child = new Chess(fen)
    if (!play(child, uci)) return false
    if (child.isCheckmate() || child.isStalemate()) return commit(uci)
    setPending(uci)
    setTimeout(() => {
      const moves = game.plies.map(p => p.uci)
      void (async () => {
        const reference = live?.lines[0] ?? (await engineSearch('coach', { fen: game.fen, moves, timeMs: 200, multiPv: 1 })).lines[0]
        const result = await engineSearch('coach', { fen: game.fen, moves: [...moves, uci], timeMs: 220, multiPv: 1 })
        const next = result.lines[0]
        const captured = next?.pv[0] ? child.get(next.pv[0].slice(2, 4) as import('chess.js').Square) : undefined
        const loss = reference && next ? Math.max(0, score(reference) + score(next)) : 0
        const risk = guide.material && captured?.color === board.turn() && captured.type !== 'p'
        if (guide.preview || guide.blunder && loss >= 200 || risk) {
          const text = [next ? 'Оценка после хода: ' + displayScore(next, -1) + '.' : '',
            loss >= 200 && guide.blunder ? 'Возможная грубая ошибка: потеря ' + loss + ' сп.' : '',
            risk ? 'Соперник может взять фигуру на ' + next.pv[0].slice(2, 4) + '.' : ''].filter(Boolean).join(' ')
          if (getGame()?.anchor === game.anchor) setWarning({ uci, text })
        } else commit(uci)
      })().catch(err => {
        if (getGame()?.anchor === game.anchor) { fail(String(err)); commit(uci) }
      }).finally(() => setPending(''))
    }, 0)
    return false
  }
  function newRound(swap: boolean) {
    interruptGame(game.id)
    if (!game.outcome) update({ ...pause(game), outcome: { reason: 'Партия прервана' } })
    const next = newGame(swap ? { ...game.config, player: opposite(game.config.player) } : game.config, game.fen)
    useLab.getState().runGame({ ...next, mode: game.mode, guide, paused: false, anchor: Date.now() })
    sound('start')
  }
  const liveLines = live?.lines ?? []
  const showArrows = guide.enabled && guide.arrows && canPlay
  const arrows = showArrows ? liveLines.slice(0, guide.candidates ? 3 : 1).map((line, index) => ({
    startSquare: line.pv[0].slice(0, 2), endSquare: line.pv[0].slice(2, 4), color: index === 0 ? '#b9ed5d' : '#54c8ae',
  })) : []
  const marked: Record<string, React.CSSProperties> = {}
  if (guide.enabled && canPlay && (guide.attacked || guide.undefended)) for (const piece of board.board().flat()) {
    if (piece?.color !== board.turn()) continue
    if (guide.attacked && board.isAttacked(piece.square, opposite(piece.color))) marked[piece.square] = { boxShadow: 'inset 0 0 0 3px #e37769' }
    else if (guide.undefended && piece.type !== 'k' && !board.isAttacked(piece.square, piece.color)) marked[piece.square] = { boxShadow: 'inset 0 0 0 3px #efc579' }
  }
  const name = 'Вы'
  const captures = history.slice(0, current).filter(move => move.captured)
  const displayedBoard = current === last ? board : new Chess(fen)
  const material = (color: Color) => displayedBoard.board().flat().reduce((sum, piece) =>
    sum + (piece?.color === color ? values[piece.type] : 0), 0)
  const thinking = !game.outcome && !game.paused && engineOwnsTurn(game)
  const top = guide.enabled && guide.evaluation && current === last ? liveLines[0] : undefined
  const sign = board.turn() === 'w' ? 1 : -1
  const manualSide = (color: Color) => game.mode === 'manual' || game.mode !== 'engines' && color === game.config.player
  const clockRow = (color: Color) => <div className={'player-line duel-player ' + (board.turn() === color && !game.outcome ? 'turn' : '')}>
    <span className={'player-piece ' + color}>{manualSide(color) ? <Piece code={color + 'K'} /> :
      <img src={'/brand/' + engineFor(game, color) + '.svg'} alt="" />}</span><div className="duel-identity"><strong>{manualSide(color) ? name : engineName(engineFor(game, color))}</strong>
      <small>{sideName(color)}{!manualSide(color) ? ' · ' + (game.config.max ? 'Макс.' : '≈ ' + game.config.elo) : ''}</small></div>
    <div className="captured" aria-label="Взятые фигуры">{captures.filter(move => move.color === color).map(move =>
      <span key={move.before}><Piece code={opposite(color) + move.captured!.toUpperCase()} /></span>)}
      {material(color) > material(opposite(color)) && <small>+{material(color) - material(opposite(color))}</small>}</div>
    {color === board.turn() && thinking && <span className="thinking-dots" aria-label="Движок думает"><i /><i /><i /></span>}
    {game.config.minutes > 0 && <DuelClock game={game} turn={board.turn()} color={color} />}</div>
  const sidePanel = showPanel && mode !== 'minimal' && !focus
  const actions = <div className="game-tools row wrap">
    <IconButton title="Отменить ход" action={() => step(-1, 2)} disabled={!last}><Undo2 size={17} /></IconButton>
    <IconButton title="Повторить ход" action={() => step(1, 2)} disabled={!game.future.length}><Redo2 size={17} /></IconButton>
    <IconButton title="Перезапустить" action={() => game.outcome ? newRound(false) : setConfirm('restart')}><RotateCcw size={17} /></IconButton>
    <IconButton title="Сменить сторону" action={() => game.outcome ? newRound(true) : setConfirm('side')}><ArrowDownUp size={17} /></IconButton>
    <IconButton title="Сдаться" disabled={Boolean(game.outcome)} action={() => setConfirm('resign')}><Flag size={17} /></IconButton>
    <IconButton title="Настройки помощника" action={() => setSettingsOpen(true)}><BrainCircuit size={17} /></IconButton>
    <IconButton title="Создать ветку партии" action={() => setBranching(true)}><GitBranch size={17} /></IconButton>
  </div>
  const modeTitle = game.mode === 'engines' ? 'Движок против движка' : game.mode === 'manual' ? 'Ручная партия' : 'Игра против движка'
  return <><PageHeader title={modeTitle} subtitle={(game.mode === 'manual' ? '' : game.mode === 'engines' ?
    engineName(engineFor(game, 'w')) + ' · ' + engineName(engineFor(game, 'b')) + ' · ' : engineName(game.config.engine) + ' · ') +
    (game.config.minutes ? game.config.minutes + ' + ' + game.config.increment : 'Без времени')}>
    <select aria-label="Вид партии" value={mode} onChange={e => { setMode(e.target.value); setTab(e.target.value === 'lab' ? 'analysis' : 'moves') }}>
      <option value="classic">Классическая игра</option><option value="lab">Лаборатория</option><option value="minimal">Минимализм</option></select>
    <button className="secondary" onClick={() => update({ ...game, panel: !showPanel })} aria-pressed={showPanel}>Панель</button>
    <IconButton title={focus ? 'Выйти из концентрации' : 'Концентрация'} action={concentrate}><Maximize size={16} /></IconButton>
    <button className="primary" onClick={() => openSetup()}><Plus size={17} /> Новая партия</button>
  </PageHeader>
    <div className={'workspace game-workspace ' + (!sidePanel ? 'workspace-solo' : '') + (mode === 'lab' ? ' desk-lab' : '')}>
      <div className="board-column duel-board">
        {clockRow(flip ? 'w' : 'b')}
        <div className="board-with-rail"><EvaluationRail value={top ? score(top) * sign : undefined} label={displayScore(top, sign)}
          visible={guide.enabled && guide.evaluation} flip={flip} />
          <Board fen={fen} flip={flip} last={history[current - 1]?.lan} canMove={canPlay} playMove={onMove} arrows={arrows} marked={marked}
            pgn={() => gamePgn(game)} capture={Boolean(history[current - 1]?.captured && current === last)} /></div>
        {clockRow(flip ? 'b' : 'w')}
        <BoardNav current={current} last={last} navigate={n => setAt(n === last ? null : n)} flip={turnBoard}>
          <IconButton title={game.paused ? 'Продолжить' : 'Пауза'} disabled={Boolean(game.outcome)} action={pauseToggle}>{game.paused ? <Play size={17} /> : <Pause size={17} />}</IconButton>
        </BoardNav>
        {!sidePanel && actions}
      </div>
      {sidePanel && <><SplitGrip /><section className="panel stack duel-panel">
        <div className="row between"><h2>Партия</h2><span className={'tag ' + (guide.enabled ? 'green' : '')}>{game.unrated ? 'Вне рейтинга' : guide.enabled ? 'Обучение' : 'Стандартная игра'}</span></div>
        <div className={'game-state' + (game.outcome ? ' finish-state ' + (game.outcome.winner === game.config.player ? 'victory' : game.outcome.winner ? 'defeat' : 'draw') : '')}><strong>{game.outcome ? finishText(game) : current !== last ? 'Просмотр истории' : game.paused ? 'Пауза' : game.manualTurn ? 'Ручной ход за ИИ' : canPlay ? 'Ваш ход' : 'Движок думает'}</strong>
          <small>{game.outcome?.reason ?? (game.paused ? 'Партия сохранена' : sideName(board.turn()) + ' ходят')}</small></div>
        {error && <p className="error">{error}</p>}
        {pending && <p className="muted">Проверяем ход…</p>}
        <div className="workspace-tabs" role="tablist" aria-label="Панели партии">{[['moves', 'Ходы'], ['analysis', 'Анализ'], ['assistant', 'Подсказки']].map(([id, title]) =>
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{title}</button>)}</div>
        {tab === 'moves' && <div className="moves-grid duel-moves">{history.map((move, i) => <button key={i} className={current === i + 1 ? 'selected' : ''}
          onClick={() => setAt(i + 1 === last ? null : i + 1)}><small>{i % 2 === 0 ? Math.floor(i / 2) + 1 + '.' : '…'}</small> {move.san}
          {['override', 'expedited'].includes(game.plies[i].source ?? '') && <i title={game.plies[i].source === 'override' ? 'Ручной ход за ИИ' : 'Досрочный ход движка'} className="intervention-dot" />}</button>)}
          {!history.length && <span className="muted">Ходы появятся здесь</span>}</div>}
        {actions}
        <div className="row wrap game-quick-actions">
          <button className="text-button" disabled={!last} onClick={() => step(-1, 1)}>Отменить полуход</button>
          <button className="text-button" disabled={!game.future.length} onClick={() => step(1, 1)}>Вернуть полуход</button>
          <button className="text-button" disabled={Boolean(game.outcome)} onClick={() => setEditing(true)}>Соперник</button>
          {current !== last && <button className="secondary" onClick={() => openBranch(true)}>Продолжить с этой позиции</button>}
        </div>
        {!game.outcome && current === last && <div className="row wrap game-quick-actions">
          <button className="secondary" disabled={!engineOwnsTurn(game)} onClick={() => {
            interruptGame(game.id)
            update({ ...game, manualTurn: true, unrated: true, paused: false, anchor: game.anchor ?? Date.now() })
          }}>Сделать ход за ИИ</button>
          {game.manualTurn && <button className="secondary" onClick={() => update({ ...game, manualTurn: false })}>Вернуть управление</button>}
          <button className="text-button" disabled={!thinking} onClick={() => moveEngineNow(game)}>Ход сейчас</button>
          <button className="text-button" disabled={!thinking} onClick={() => interruptGame(game.id)}>Пересчитать</button>
          <button className="text-button" onClick={() => {
            interruptGame(game.id)
            update({ ...pause(game), config: { ...game.config, player: opposite(game.config.player) }, manualTurn: false, unrated: true })
            turnBoard()
          }}>Передать сторону</button>
        </div>}
        {game.paused && !game.outcome && <button className="primary" onClick={pauseToggle}><Play size={16} /> Продолжить</button>}
        {game.outcome && <button className="primary" onClick={() => newRound(true)}><RotateCcw size={16} /> Реванш</button>}
        {!game.outcome && board.turn() === game.config.player && claimReason(board) &&
          <button className="secondary" onClick={() => update({ ...pause(game), outcome: { reason: claimReason(board) } })}>Заявить ничью</button>}
        {drawMoves.length > 0 && <details><summary>Заявить ничью намеченным ходом</summary><div className="row wrap detail-body">
          {drawMoves.map(({ move, reason }) => <button className="secondary" key={move.lan} title={reason} onClick={() =>
            update({ ...pause(game), outcome: { reason: reason + ' · намеченный ход ' + move.san } })}>{move.san}</button>)}
        </div></details>}
        {tab === 'analysis' && <div className="subsection stack">
          <div className="row between"><h3>Оценка позиции</h3><strong className="mono accent">{displayScore(top, sign)}</strong></div>
          {!guide.enabled && <p className="muted small">В честной игре оценка и варианты скрыты. Откройте лабораторию для разбора.</p>}
          {guide.enabled && guide.candidates && liveLines.map(row => <div className="pv-line" key={row.pv[0]}>
            <span className="mono">{displayScore(row, sign)}</span><span>{variation(fen, row.pv.slice(0, 6)).join(' ')}</span></div>)}
        </div>}
        {tab === 'assistant' && !guide.enabled && <button className="secondary" onClick={() => setSettingsOpen(true)}><BrainCircuit size={16} /> Настроить помощника</button>}
        {tab === 'assistant' && guide.enabled && <div className="subsection stack">
          <div className="row between"><h3>Помощник</h3>{guide.evaluation && <span className="mono accent">{displayScore(liveLines[0], board.turn() === 'w' ? 1 : -1)}</span>}</div>
          {guide.best && <button className="secondary" disabled={!canPlay} onClick={() => {
            setHint(true)
            if (!live) void engineSearch('coach', { fen, timeMs: 240, multiPv: 1 }).then(result => setLive(result)).catch(err => fail(String(err)))
          }}><Lightbulb size={16} /> Лучший ход</button>}
          {(hint || guide.candidates) && liveLines.slice(0, guide.candidates ? 3 : 1).map(line => <div key={line.pv[0]} className="pv-line">
            <span className="mono">{displayScore(line)}</span><span>{variation(fen, guide.variations ? line.pv.slice(0, 6) : line.pv.slice(0, 1)).join(' ')}</span></div>)}
          {guide.explanation && liveLines[0] && <p className="muted small">{liveLines[0].mate === null ? 'Первый вариант даёт наивысшую оценку по текущему расчёту.' : 'В первом варианте рассчитан вынужденный мат.'}</p>}
          {threat && <p className="muted small">Если пропустить ход: {threat}</p>}
        </div>}
        <button className="secondary between" onClick={analyseCurrent}>Открыть анализ <ChevronRight size={16} /></button>
        <div className="row wrap"><button className="text-button" onClick={() => exportFile('chess-lab.pgn', gamePgn(game))}>Скачать PGN</button>
          <button className="text-button" onClick={() => void copyText(fen).catch(err => fail(String(err)))}>Скопировать FEN</button>
          <button className="text-button" onClick={() => void copyText(gamePgn(game)).catch(err => fail(String(err)))}>Копировать PGN</button></div>
      </section></>}
    </div>
    {editing && <GameSetup editing={game} close={() => setEditing(false)} />}
    {branching && <Dialog title="Ветка партии" close={() => setBranching(false)}><div className="modal-body stack">
      <p className="muted">Новая партия унаследует историю и часы на полуходе {current}.</p>
      <button className="primary" onClick={() => { openBranch(); setBranching(false) }}>Создать из этой позиции</button>
      <button className="secondary" onClick={() => { useLab.getState().duplicateTab(game.id); setBranching(false) }}>Дублировать партию</button>
      <div className="row"><NumberField label="Сколько полуходов отменить" value={clockJump} min={1} max={Math.max(1, last)} onChange={setClockJump} />
        <button className="secondary" disabled={!last} onClick={() => { step(-1, clockJump); setBranching(false) }}>Отменить несколько</button></div>
      {game.parent && <button className="text-button" onClick={() => {
        const state = useLab.getState()
        const parent = state.games.find(row => row.id === game.parent?.id)
        if (parent) state.runGame(parent)
        else state.notify('Исходная запись удалена.', 'error')
      }}>Исходная партия</button>}
      <button className="text-button" onClick={() => {
        const state = useLab.getState()
        const parent = state.games.find(row => row.id === game.parent?.id) ?? state.games.find(row => row.parent?.id === game.id)
        useLab.setState({ comparison: parent ? [parent.id, game.id] : null })
        state.go('compare')
      }}>Сравнить партии</button>
    </div></Dialog>}
    {oldLine && <Dialog title="Прежнее продолжение" close={() => setOldLine(undefined)}><div className="modal-body stack">
      <p>Сохранить отменённые ходы в отдельной ветке?</p>
      <button className="primary" onClick={() => {
        useLab.getState().put('games', archiveFuture(game))
        commit(oldLine, true); setOldLine(undefined)
      }}>Сохранить ветку и сыграть</button>
      <button className="secondary" onClick={() => { commit(oldLine, true); setOldLine(undefined) }}>Сыграть без ветки</button>
    </div></Dialog>}
    {settingsOpen && <Dialog title="Шахматный помощник" close={() => setSettingsOpen(false)}><div className="stack modal-body">
      {Object.entries(guideLabels).map(([key, label]) => <Toggle key={key} label={label} value={guide[key as keyof Guide]}
        onChange={value => { const stored = getGame(); if (stored) update({ ...stored, guide: { ...guide, [key]: value } }) }} />)}
    </div></Dialog>}
    {confirm && <Dialog title={confirm === 'resign' ? 'Сдаться?' : confirm === 'side' ? 'Сменить сторону?' : 'Перезапустить партию?'} close={() => setConfirm(undefined)}>
      <div className="modal-body stack"><p className="muted">Текущая запись останется в истории.</p>
        <div className="row"><button className="secondary" onClick={() => setConfirm(undefined)}>Отмена</button>
          <button className="primary" onClick={() => {
            if (confirm === 'resign') update({ ...pause(game), outcome: { winner: opposite(game.config.player), reason: 'Игрок сдался' } })
            else newRound(confirm === 'side')
            setConfirm(undefined)
          }}>Подтвердить</button></div></div></Dialog>}
    {warning && <Dialog title="Проверка хода" close={() => setWarning(undefined)}>
      <div className="modal-body stack"><p>{warning.text || 'Ход допустим.'}</p>
        <div className="row"><button className="secondary" onClick={() => setWarning(undefined)}>Выбрать другой ход</button>
          <button className="primary" onClick={() => { commit(warning.uci); setWarning(undefined) }}>Сыграть</button></div></div></Dialog>}
  </>
}

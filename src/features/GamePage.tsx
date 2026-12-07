import { useEffect, useMemo, useRef, useState } from 'react'
import { Chess, type Color } from 'chess.js'
import { ArrowDownUp, BrainCircuit, ChevronRight, Cpu, Flag, GitBranch, Lightbulb, Maximize, Pause, Play, Plus, Redo2, RotateCcw, Undo2, Upload } from 'lucide-react'
import { analyse, exportFile, useLab, copyText } from '../core/store'
import { clockAt, formatClock, gameBoard, gamePgn, moveGame, newGame, pause, stepGame } from '../core/game'
import { claimReason, intendedDraws, opposite, play, sideName, START, values, variation } from '../core/chess'
import { displayScore, engineSearch, score, stopEngine } from '../core/engine'
import { interruptGame, moveEngineNow } from '../core/game-runtime'
import { archiveFuture, engineFor, engineOwnsTurn, enginePlaysColor, forkGame } from '../core/workbench'
import type { EngineResult, Game, Guide } from '../core/types'
import { Board, BoardNav, Dialog, EvaluationRail, Field, IconButton, NumberField, PageHeader, Piece, Toggle, useFlip, useHotkey } from '../ui/common'
import { moveCue, sound } from '../ui/sound'
import { GameSetup, engineName } from './GameSetup'
import { CoachButton, gameContext } from './AiCoach'
import { SplitGrip } from '../ui/SplitGrip'
import { describeChoice, prepareOpponent, strengthRange } from '../core/opponents'
import { getEngine, getEngineEntries } from '../core/store'
import { difficultyLabels, targetStrength, ultimateLimits, ultimatePresets } from '../core/difficulty'
import { PracticeProgress } from './HumanEvaluation'
import { invoke, isTauri } from '@tauri-apps/api/core'

export const guideLabels: Record<keyof Guide, string> = {
  enabled: 'Учебный режим', best: 'Лучший ход', candidates: 'Сильные ходы', arrows: 'Стрелки на доске',
  attacked: 'Атакованные фигуры', undefended: 'Незащищённые фигуры', blunder: 'Грубые ошибки',
  material: 'Потеря материала', evaluation: 'Оценка позиции', threats: 'Угрозы соперника',
  explanation: 'Объяснение хода', preview: 'Предварительная оценка хода', variations: 'Продолжения',
}
const finishText = (game: Game) => {
  if (!game.outcome) return ''
  if (!game.outcome.winner) return game.outcome.reason === 'Партия прервана' ? 'Партия прервана' : 'Ничья'
  if (game.mode === 'manual' || game.mode === 'engines') return game.outcome.winner === 'w' ? 'Победа белых' : 'Победа чёрных'
  return game.outcome.winner === game.config.player ? 'Победа' : 'Поражение'
}
const engineStages: Record<string,string> = { queue: 'Ожидание ресурсов', spawn: 'Запуск движка', uci: 'Рукопожатие UCI',
  ready: 'Ожидание готовности', weights: 'Загрузка модели', search: 'Расчёт позиции', stop: 'Получаем ход после остановки',
  delay: 'Искусственная пауза', recovery: 'Восстановление процесса' }
function EngineTurnStatus({ id }: { id: string }) {
  const phase = useLab(state => state.gameEngineStages?.[id])
  const [native, setNative] = useState('')
  useEffect(() => {
    if (!isTauri()) return
    let live = true
    const update = () => void invoke<{ active: { channel: string; stage: string }[] }>('engine_diagnostics')
      .then(report => { if (live) setNative(report.active.find(task => task.channel === 'game:' + id)?.stage ?? '') }).catch(() => {})
    update()
    const timer = setInterval(update, 540)
    return () => { live = false; clearInterval(timer) }
  }, [id])
  return <small className="muted" role="status">{engineStages[phase ?? native] ?? 'Выбор хода'}</small>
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
  const [alternate, setAlternate] = useState<Game>()
  const [oldLine, setOldLine] = useState<string>()
  const [clockJump, setClockJump] = useState(2)
  const [branching, setBranching] = useState(false)
  const controls = useRef<HTMLElement>(null)
  const showPanel = game.panel ?? settings.showPanel
  const [mode, setMode] = useState('classic')
  const [tab, setTab] = useState('moves')
  useEffect(() => {
    if (game.outcome) sound(game.outcome.winner ? game.outcome.winner === game.config.player ? 'win' : 'loss' : 'end')
  }, [game.outcome])
  useEffect(() => {
    const panel = controls.current
    const column = panel?.parentElement
    if (!panel || !column) return
    const measure = () => column.style.setProperty('--control-height', Math.ceil(panel.getBoundingClientRect().height) + 'px')
    const observer = new ResizeObserver(measure)
    measure()
    observer.observe(panel)
    return () => observer.disconnect()
  }, [])
  const drawMoves = useMemo(() => !game.outcome && board.turn() === game.config.player && !claimReason(board) ?
    intendedDraws(board) : [], [board, game.outcome, game.config.player])
  const current = Math.min(at ?? game.plies.length, game.plies.length)
  const last = game.plies.length
  const history = board.history({ verbose: true })
  const fen = current === last ? board.fen() : current ? history[current - 1].after : game.fen
  const canPlay = !game.paused && !game.outcome && current === last && !engineOwnsTurn(game)
  const engineMove = (index: number) => {
    const source = game.plies[index]?.source
    return source ? ['engine', 'book', 'expedited'].includes(source) :
      Boolean(history[index] && enginePlaysColor(game, history[index].color))
  }
  const replaceAt = current === last ? game.plies.findLastIndex((_, index) => engineMove(index)) :
    engineMove(current - 1) ? current - 1 : -1
  const analyseCurrent = () => analyse(game.fen, game.plies.map(p => p.uci), current, game.id)
  const getGame = () => useLab.getState().games.find(item => item.id === game.id)
  function setAt(ply: number | null) {
    const stored = getGame()
    const target = ply != null && ply < last ? ply : null
    if (stored && (stored.viewPly ?? null) !== target) update({ ...stored, viewPly: target })
  }
  function step(direction: -1 | 1, amount: number) {
    const stored = getGame()
    if (!stored || (direction === -1 ? stored.plies.length < amount : !stored.future.length)) return
    interruptGame(stored.id)
    setWarning(undefined)
    update(stepGame(stored, direction, Date.now(), amount))
  }
  function resumeAt() {
    if (current === last) return
    setOldLine('resume')
  }
  function takeControl(both: boolean, replace = false) {
    const stored = getGame()
    if (!stored || stored.mode === 'manual' || (!replace && (stored.outcome || current !== last))) return
    if (replace ? replaceAt < 0 || stored.plies !== game.plies : !both && !engineOwnsTurn(stored)) return
    const now = Date.now()
    interruptGame(stored.id)
    setWarning(undefined)
    const next = replace ? stepGame(stored, -1, now, stored.plies.length - replaceAt) : stored
    update({ ...next, manualTurn: !both, manualBoth: both, unrated: true, intervened: true, paused: false,
      anchor: next.anchor ?? now, viewPly: null, technicalFailure: undefined })
  }
  function returnControl() {
    const stored = getGame()
    if (!stored || (!stored.manualTurn && !stored.manualBoth)) return
    interruptGame(stored.id)
    update({ ...stored, manualTurn: false, manualBoth: false, viewPly: null })
  }
  function resolveContinuation(archive: boolean) {
    const stored = getGame()
    if (!stored || !oldLine) return
    if (oldLine === 'resume') {
      if (current === last || stored.plies !== game.plies) return setOldLine(undefined)
      interruptGame(stored.id)
      const now = Date.now()
      const next = stepGame(stored, -1, now, last - current)
      if (archive) useLab.getState().put('games', archiveFuture(next))
      update({ ...next, future: [], paused: false, anchor: now })
    } else if (commit(oldLine, true) && archive) useLab.getState().put('games', archiveFuture(stored))
    setOldLine(undefined)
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
  useHotkey(settings.keys.pause, () => { if (!document.querySelector('[role="dialog"]')) pauseToggle() })
  useHotkey('ArrowLeft', () => setAt(Math.max(0, current - 1)))
  useHotkey('ArrowRight', () => setAt(current + 1 >= last ? null : current + 1))
  const controlHotkey = (action: () => void) => () => {
    if (!document.querySelector('[role="dialog"]')) action()
  }
  useHotkey('z', controlHotkey(() => step(-1, 1)))
  useHotkey('x', controlHotkey(() => step(-1, 2)))
  useHotkey('y', controlHotkey(() => step(1, 1)))
  useHotkey('j', controlHotkey(resumeAt))
  useHotkey('b', controlHotkey(openBranch))
  useHotkey('m', controlHotkey(() => game.manualTurn || game.manualBoth ? returnControl() : takeControl(true)))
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
      currentGame.plies !== game.plies || currentGame.anchor !== game.anchor || currentGame.viewPly != null) return false
    if (currentGame.future.length && !resolveFuture && !(currentGame.manualTurn && currentGame.future.length === 1)) {
      if (!play(gameBoard(currentGame), uci)) return false
      setOldLine(uci); return false
    }
    const next = moveGame(currentGame, uci, Date.now(), currentGame.manualTurn || currentGame.manualBoth ? 'override' : 'player')
    if (next === currentGame) return false
    update(next)
    if (next.plies.length > currentGame.plies.length) sound(moveCue(gameBoard(next).history({ verbose: true }).at(-1)))
    return true
  }

  function onMove(uci: string) {
    if (!canPlay || pending) return false
    if (game.manualTurn || game.manualBoth || !guide.enabled || !guide.preview && !guide.blunder && !guide.material) return commit(uci)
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
    const state = useLab.getState()
    const profile = state.opponents.find(row => row.id === game.config.opponent?.id)
    const base = swap ? { ...game.config, player: opposite(game.config.player) } : game.config
    const config = profile && !game.training ? prepareOpponent(profile, base, { games: state.games, reviews: state.reviews, entries: getEngineEntries(state) },
      base.opponent?.concealed) : base
    const next = newGame(config, game.fen)
    const trainingStart = swap && game.training?.startCp != null ? -game.training.startCp : game.training?.startCp
    const training = game.training && { ...game.training, startCp: trainingStart,
      kind: swap && game.training.kind !== 'odds' ? game.training.kind === 'swindle' ? 'convert' as const : 'swindle' as const : game.training.kind,
      samples: trainingStart == null ? undefined : [{ ply: 0, cp: trainingStart }], bestCp: trainingStart, bestAt: 0 }
    if (training?.kind === 'odds' && training.source === 'clock') Object.assign(next.clock, game.training?.startClock ?? next.clock)
    state.runGame({ ...next, mode: game.mode, guide, paused: false, anchor: Date.now(), training, unrated: Boolean(training) || undefined })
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
  const thinking = !game.outcome && !game.paused && at == null && !game.technicalFailure && engineOwnsTurn(game)
  const failure = useLab.getState().engineFailures.find(row => row.id === game.technicalFailure)
  const top = guide.enabled && guide.evaluation && current === last ? liveLines[0] : undefined
  const sign = board.turn() === 'w' ? 1 : -1
  const manualSide = (color: Color) => !enginePlaysColor(game, color)
  const hiddenOpponent = Boolean(game.config.opponent?.concealed && !game.opponentRevealed && !game.outcome)
  const opponentLabel = (color: Color) => hiddenOpponent ? 'Скрытый соперник' :
    (game.mode !== 'engines' ? game.config.ultimate ? 'Победитель · Stockfish 19' : game.config.opponent?.name : undefined) ??
      engineName(engineFor(game, color))
  function strengthLabel(color: Color) {
    const config = color === 'b' && game.blackConfig ? game.blackConfig : game.config
    if (config.max) return 'Макс.'
    if (config.targetElo != null) {
      const tuning = targetStrength(getEngine(engineFor(game, color)), config.targetElo)
      return tuning.strict ? tuning.applied : 'Цель ' + config.targetElo + ' Elo · приблизительно'
    }
    if (config.difficulty != null) return difficultyLabels[config.difficulty] ?? ''
    const range = strengthRange(getEngine(engineFor(game, color)))
    if (!range || config.elo < range.min || config.elo > range.max) return ''
    return range.unit === 'UCI Elo' ? 'UCI Elo ' + config.elo : range.unit === 'уровни модели Maia' ? 'Maia ' + config.elo : ''
  }
  const currentDecision = game.plies[current - 1]?.decision
  const clockRow = (color: Color) => <div className={'player-line duel-player ' + (board.turn() === color && !game.outcome ? 'turn' : '')}>
    <span className={'player-piece ' + color}>{manualSide(color) ? <Piece code={color + 'K'} /> :
      !hiddenOpponent && ['stockfish','maia'].includes(engineFor(game, color)) ? <img src={'/brand/' + engineFor(game, color) + '.svg'} alt="" /> : <Cpu size={19} />}</span><div className="duel-identity"><strong>{manualSide(color) ? name : opponentLabel(color)}</strong>
      <small>{[sideName(color), !manualSide(color) && !hiddenOpponent && strengthLabel(color)].filter(Boolean).join(' · ')}</small></div>
    <div className="captured" aria-label="Взятые фигуры">{captures.filter(move => move.color === color).map(move =>
      <span key={move.before}><Piece code={opposite(color) + move.captured!.toUpperCase()} /></span>)}
      {material(color) > material(opposite(color)) && <small>+{material(color) - material(opposite(color))}</small>}</div>
    {color === board.turn() && thinking && <span className="thinking-dots" aria-label="Движок думает"><i /><i /><i /></span>}
    {game.config.minutes > 0 && <DuelClock game={game} turn={board.turn()} color={color} />}</div>
  const sidePanel = showPanel && mode !== 'minimal' && !focus
  const actions = <div className="game-tools row wrap">
    <IconButton title="Перезапустить" action={() => game.outcome ? newRound(false) : setConfirm('restart')}><RotateCcw size={17} /></IconButton>
    <IconButton title="Сменить сторону" action={() => game.outcome ? newRound(true) : setConfirm('side')}><ArrowDownUp size={17} /></IconButton>
    <IconButton title="Сдаться" disabled={Boolean(game.outcome)} action={() => setConfirm('resign')}><Flag size={17} /></IconButton>
    <IconButton title="Настройки помощника" action={() => setSettingsOpen(true)}><BrainCircuit size={17} /></IconButton>
    <IconButton title="Создать ветку партии" action={() => setBranching(true)}><GitBranch size={17} /></IconButton>
  </div>
  const modeTitle = game.mode === 'engines' ? 'Движок против движка' : game.mode === 'manual' ? 'Ручная партия' : 'Игра против движка'
  return <><PageHeader title={modeTitle} subtitle={(game.mode === 'manual' ? '' : game.mode === 'engines' ?
    engineName(engineFor(game, 'w')) + ' · ' + engineName(engineFor(game, 'b')) + ' · ' : opponentLabel(opposite(game.config.player)) + ' · ') +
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
        {game.config.ultimate && <div className="game-history-navigation small">
          <strong>{ultimatePresets[game.config.ultimate].name}</strong>
          <small className="muted"> · {ultimateLimits(game.config.ultimate, settings.limits, game.config.minutes)}</small>
        </div>}
        <div className="game-history-navigation" aria-label="Просмотр истории" role="group">
          <small className="muted">Просмотр истории</small>
          <BoardNav current={current} last={last} navigate={n => setAt(n === last ? null : n)} flip={turnBoard} />
        </div>
        <section ref={controls} className="game-controls stack" aria-label="Управление партией">
          <div className="row wrap">
            <button className="secondary" title="Последний полуход · Z" aria-keyshortcuts="Z" disabled={!last} onClick={() => step(-1, 1)}><Undo2 size={15} /> Отменить полуход</button>
            <button className="secondary" title="Два полухода · X" aria-keyshortcuts="X" disabled={last < 2} onClick={() => step(-1, 2)}>Отменить два полухода</button>
            <button className="secondary" title="Повторить один отменённый полуход · Y" aria-keyshortcuts="Y" disabled={!game.future.length} onClick={() => step(1, 1)}><Redo2 size={15} /> Повторить полуход</button>
            <button className="secondary" title="Изменить текущую партию · J" aria-keyshortcuts="J" disabled={current === last} onClick={resumeAt}>Продолжить с этой позиции</button>
            <button className="secondary" title="Создать отдельную партию · B" aria-keyshortcuts="B" onClick={() => openBranch()}><GitBranch size={15} /> Создать ветку</button>
          </div>
          <div className="row wrap">
            <button className="secondary" title="Управление часами и расчётом" disabled={Boolean(game.outcome)} onClick={pauseToggle}>
              {game.paused ? <Play size={15} /> : <Pause size={15} />}{game.paused ? 'Продолжить партию' : 'Пауза партии'}</button>
            {game.mode !== 'manual' && <>
              <button className="secondary" title="Перехватить один ответ движка" disabled={Boolean(game.outcome) || current !== last || !engineOwnsTurn(game)}
                onClick={() => takeControl(false)}>Сделать ход за ИИ</button>
              <button className="secondary" title="Заменить последний или выбранный ход движка" disabled={replaceAt < 0}
                onClick={() => takeControl(false, true)}>Заменить ход ИИ</button>
              <button className="secondary" title="Управлять обеими сторонами · M" aria-keyshortcuts="M" aria-pressed={Boolean(game.manualBoth)}
                disabled={Boolean(game.outcome) || current !== last || game.manualBoth} onClick={() => takeControl(true)}>Играть за обе стороны</button>
              <button className="secondary" title="Возобновить управление движком · M" disabled={!game.manualTurn && !game.manualBoth}
                onClick={returnControl}>Вернуть управление компьютеру</button>
              <button className="text-button" disabled={!thinking} onClick={() => moveEngineNow(game)}>Ход сейчас</button>
            </>}
          </div>
          {(game.manualTurn || game.manualBoth) && <small className="accent" role="status">{game.manualBoth ? 'Ручное управление обеими сторонами' : 'Ручное управление следующим ходом ИИ'}</small>}
        </section>
        {!sidePanel && actions}
      </div>
      {sidePanel && <><SplitGrip /><section className="panel stack duel-panel">
        <div className="row between"><h2>Партия</h2><span className={'tag ' + (guide.enabled ? 'green' : '')}>{game.unrated ? 'Вне рейтинга' : guide.enabled ? 'Обучение' : 'Стандартная игра'}</span></div>
        <div className="row wrap"><CoachButton context={gameContext(game, current)} text="ИИ-тренер" />
          {game.outcome && <CoachButton context={gameContext(game, current)} text="Краткий разбор" prompt="Разбери партию: итог, три ключевых момента и следующая тренировка." register={false} />}
          {guide.enabled && current > 0 && <CoachButton context={gameContext(game, current)} text="Последний ход" prompt="Объясни последний ход: что изменилось и почему?" register={false} />}
        </div>
        <div className={'game-state' + (game.outcome ? ' finish-state ' + (game.outcome.winner === game.config.player ? 'victory' : game.outcome.winner ? 'defeat' : 'draw') : '')}><strong>{game.outcome ? finishText(game) : current !== last ? 'Просмотр истории' : game.paused ? 'Пауза' : game.manualTurn ? 'Ручной ход за ИИ' : canPlay ? 'Ваш ход' : 'Движок думает'}</strong>
          <small>{game.outcome?.reason ?? (game.paused ? 'Партия сохранена' : sideName(board.turn()) + ' ходят')}</small></div>
        {error && <p className="error">{error}</p>}
        {thinking && <EngineTurnStatus id={game.id} />}
        {failure && <div className="game-state stack" role="alert">
          <strong>Технический сбой · полуход {failure.ply + 1}</strong>
          <small>{failure.engine}{failure.version ? ' · ' + failure.version : ''} · {engineStages[failure.task?.stage ?? ''] ?? 'Получение хода'}</small>
          <small>{failure.reason} · {failure.recovery}</small>
          {failure.task && <small>PID {failure.task.pid ?? '—'} · ожидание {failure.task.elapsedMs} мс · таймаут этапа {failure.task.timeoutMs ?? '—'} мс</small>}
          <div className="row wrap">
            <button className="secondary" disabled={Boolean(game.outcome)} onClick={() => update({ ...game, technicalFailure: undefined, paused: false, anchor: game.anchor ?? Date.now(), viewPly: null })}>Повторить ход</button>
            <button className="text-button" disabled={Boolean(game.outcome)} onClick={() => setEditing(true)}>Сменить движок</button>
            <button className="text-button" disabled={Boolean(game.outcome)} onClick={() => takeControl(false)}>Сделать ход вручную</button>
            <button className="text-button" onClick={() => void copyText(JSON.stringify(failure, null, 2)).catch(err => fail(String(err)))}>Копировать отчёт об ошибке</button>
          </div>
          {failure.log?.length ? <details><summary>Последние сообщения UCI</summary><pre className="uci-log">{[...failure.log].reverse().map(line => line.direction + ' ' + line.message).join('\n')}</pre></details> : null}
        </div>}
        {pending && <p className="muted">Проверяем ход…</p>}
        {hiddenOpponent && <button className="text-button" onClick={() => update({ ...game, opponentRevealed: true })}>Раскрыть соперника</button>}
        {!hiddenOpponent && game.config.opponent && <small className="muted">{engineName(game.config.engine)} · {game.config.profile}
          {game.config.opponent.adjustment ? ' · ' + game.config.opponent.adjustment : ''}</small>}
        <PracticeProgress game={game} />
        {!hiddenOpponent && currentDecision && <details className="small"><summary>Почему соперник сыграл этот ход?</summary>
          <p className="muted small">{describeChoice(currentDecision)}</p>
          <small>Расчёт {currentDecision.searchMs ?? '—'} мс · дополнительная пауза {currentDecision.delayMs ?? '—'} мс
            {currentDecision.allowedLoss != null ? ' · допуск ' + currentDecision.allowedLoss + ' сп.' : ''}</small>
          {currentDecision.considered?.map(row => <div className="record-line" key={row.uci}><span>{row.uci}</span>
            <small>{row.score ?? '—'} · потеря {row.loss ?? '—'} · характер {row.fit ?? '—'}{row.probability == null ? '' : ' · Maia ' + (row.probability * 100).toFixed(1) + '%'}</small></div>)}
          <CoachButton context={gameContext(game, current)} prompt="Почему соперник выбрал этот ход и как он связан с характером?" register={false} />
        </details>}
        {!hiddenOpponent && game.bookState && <small className="muted" title={game.bookState.name}>{{
          book: 'В дебютной книге', transposition: 'Возврат в книгу через транспозицию', out: 'Выход из теории', engine: 'Самостоятельный расчёт'
        }[game.bookState.kind]}{game.bookState.name ? ' · ' + game.bookState.name : ''}</small>}
        <div className="workspace-tabs" role="tablist" aria-label="Панели партии">{[['moves', 'Ходы'], ['analysis', 'Анализ'], ['assistant', 'Подсказки']].map(([id, title]) =>
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{title}</button>)}</div>
        {tab === 'moves' && <div className="moves-grid duel-moves">{history.map((move, i) => <button key={i} className={current === i + 1 ? 'selected' : ''}
          onClick={() => setAt(i + 1 === last ? null : i + 1)}><small>{i % 2 === 0 ? Math.floor(i / 2) + 1 + '.' : '…'}</small> {move.san}
          {['override', 'expedited'].includes(game.plies[i].source ?? '') && <i title={game.plies[i].source === 'override' ? 'Ручной ход за ИИ' : 'Досрочный ход движка'} className="intervention-dot" />}</button>)}
          {!history.length && <span className="muted">Ходы появятся здесь</span>}</div>}
        {actions}
        <div className="row wrap game-quick-actions">
          <button className="text-button" disabled={Boolean(game.outcome) || hiddenOpponent} onClick={() => setEditing(true)}>Соперник</button>
        </div>
        {!game.outcome && current === last && <div className="row wrap game-quick-actions">
          <button className="text-button" disabled={!thinking} onClick={() => interruptGame(game.id)}>Пересчитать</button>
          <button className="text-button" onClick={() => {
            interruptGame(game.id)
            update({ ...pause(game), config: { ...game.config, player: opposite(game.config.player) }, manualTurn: false, manualBoth: false, unrated: true, intervened: true })
            turnBoard()
          }}>Передать сторону</button>
        </div>}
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
            if (!hint) update({ ...game, hintsUsed: (game.hintsUsed ?? 0) + 1 })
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
    {alternate && <GameSetup branch={alternate} close={() => setAlternate(undefined)} />}
    {branching && <Dialog title="Ветка партии" close={() => setBranching(false)}><div className="modal-body stack">
      <p className="muted">Новая партия унаследует историю и часы на полуходе {current}.</p>
      <button className="primary" onClick={() => { openBranch(); setBranching(false) }}>Создать из этой позиции</button>
      <button className="secondary" onClick={() => { setAlternate(forkGame(game, current, 'Ветка · другой соперник', guide)); setBranching(false) }}>Выбрать соперника для ветки</button>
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
      <button className="primary" onClick={() => resolveContinuation(true)}>{oldLine === 'resume' ? 'Сохранить ветку и продолжить' : 'Сохранить ветку и сыграть'}</button>
      <button className="secondary" onClick={() => resolveContinuation(false)}>{oldLine === 'resume' ? 'Продолжить без ветки' : 'Сыграть без ветки'}</button>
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

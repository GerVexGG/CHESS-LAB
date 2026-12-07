import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { BrainCircuit, Check, ChevronRight, Clipboard, GitBranch, Pencil, Pin, Plus, Square, X } from 'lucide-react'
import { analyse, copyText, useLab } from '../core/store'
import { emptyContext, lineAt } from '../core/chess-facts'
import { runCoach } from '../core/coach-run'
import { factsAnswer } from '../core/coach-answer'
import { positionFacts } from '../core/chess-facts'
import { engineOwnsTurn, forkGame } from '../core/workbench'
import { defaultConfig, gameBoard, moveGame, newGame, pause } from '../core/game'
import type { Candidate, CoachChat, CoachContext, CoachMessage, CoachMode, CoachProvider, CoachStage } from '../core/coach-types'
import type { Game } from '../core/types'
import { Board, BoardNav, Dialog, Empty, Field, IconButton, PageHeader, useFlip } from '../ui/common'

const modes: [CoachMode, string][] = [['quick','Быстрый'],['deep','Подробный'],['guided','Обучающий'],
  ['analysis','Аналитический'],['opening','Дебютный консультант'],['review','Разбор партии']]
const stages: Record<CoachStage, string> = {
  analysis: 'Анализ позиции', engine: 'Получение данных движка', facts: 'Подготовка шахматных фактов',
  generating: 'Генерация объяснения', validating: 'Проверка ответа', done: 'Готово', error: 'Ответ по шахматным фактам',
}
const sources = { rules: 'Правила', position: 'Геометрия', heuristic: 'Эвристика', stockfish: 'Stockfish',
  maia3: 'Maia-3', catalog: 'Каталог', archive: 'Локальные данные', exercise: 'Упражнение' }
const commonQuestions = ['Объясни текущую позицию', 'Объясни последний ход', 'Какие здесь угрозы?', 'Что мне следует изучить?']
const openingQuestions = ['Зачем играть этот дебют?', 'Какие его преимущества?', 'Какие недостатки?', 'Насколько он сложен?',
  'Какие основные идеи?', 'Какой план за белых?', 'Какой план за чёрных?', 'Какие типичные ошибки?',
  'Что делать при отклонении соперника?', 'Чем этот дебют отличается от другого?']
const trainingQuestions = ['Дай небольшую подсказку', 'На какие фигуры смотреть?', 'Объясни тактический мотив', 'Разбери альтернативы']

type Running = { chat: string; token: string; stage: CoachStage; draft: string; thinking: string; abort: AbortController }
type CoachUi = { open: boolean; width: number; context: CoachContext; from?: string; prompt: string; selected: Record<string, string>; running?: Running }
const useCoach = create<CoachUi>(() => ({ open: false, width: 390, context: emptyContext, prompt: '', selected: {} }))
const contexts = new Map<string, CoachContext>()

export function currentCoachContext() {
  const state = useLab.getState()
  const live = contexts.get(state.route)
  if (live) return live
  const game = state.games.find(row => row.id === state.active)
  return game ? gameContext(game) : useCoach.getState().context
}

export function gameContext(game: Game, ply = game.viewPly ?? game.plies.length): CoachContext {
  const identity = game.config.opponent
  const hidden = identity?.concealed && !game.opponentRevealed && !game.outcome
  return { scope: game.id, label: game.title ?? 'Игровая партия', gameId: game.id, start: game.fen, moves: game.plies.map(row => row.uci), ply,
    opponent: hidden ? undefined : { name: identity?.name ?? game.config.engineName ?? game.config.engine, engine: game.config.engine,
      profile: game.config.profile, modelRating: game.config.elo, book: ply === game.plies.length ? game.bookState?.name : undefined,
      decision: game.plies[ply - 1]?.decision } }
}

export function openCoach(context = currentCoachContext(), prompt = '', from?: string) {
  useCoach.setState({ open: true, context, prompt, from })
}
export function openCoachPage() {
  useCoach.setState({ open: false, context: currentCoachContext() })
  useLab.getState().go('aiCoach')
}
export function stopCoach() { useCoach.getState().running?.abort.abort() }

export function CoachButton({ context, text = 'Спросить ИИ-тренера', prompt = '', register = true }: {
  context: CoachContext; text?: string; prompt?: string; register?: boolean
}) {
  const route = useLab(state => state.route)
  const fingerprint = JSON.stringify(context)
  useEffect(() => {
    if (!register) return
    const value = JSON.parse(fingerprint) as CoachContext
    contexts.set(route, value)
    const coach = useCoach.getState()
    if (coach.open && coach.from === route && (coach.context.scope === value.scope || route === 'game' || route === 'analysis')) useCoach.setState({ context: value })
    return () => { if (contexts.get(route) === value) contexts.delete(route) }
  }, [fingerprint, register, route])
  return <button className="secondary coach-launch" onClick={() => openCoach(context, prompt, route)}><BrainCircuit size={15} /> {text}</button>
}

function keepChat(chat: CoachChat) {
  useLab.getState().put('coachChats', { ...chat, messages: chat.messages.slice(-160) })
}

function openMistake(gameId: string, ply: number) {
  const state = useLab.getState()
  const exercise = state.reviews.find(row => row.id === gameId)?.moves.find(move => move.ply === ply)
  if (exercise) { useLab.setState({ coachExercise: exercise }); state.go('coach') }
}

function selectedChat(context: CoachContext, chats: CoachChat[], id?: string) {
  return chats.find(chat => chat.id === id) ?? chats.find(chat => chat.scope === context.scope)
}

function createChat(context: CoachContext, selectionKey = context.scope) {
  const chat: CoachChat = { id: crypto.randomUUID(), title: context.label, scope: context.scope,
    mode: context.training ? 'guided' : context.openingId ? 'opening' : 'quick', messages: [] }
  keepChat(chat)
  useCoach.setState(state => ({ selected: { ...state.selected, [selectionKey]: chat.id } }))
  return chat
}

async function ask(chat: CoachChat, context: CoachContext, question: string, editing?: string, force?: 'smart' | 'ai') {
  if (!question.trim() || useCoach.getState().running) return
  const history = editing ? chat.messages.slice(0, chat.messages.findIndex(row => row.id === editing)) : chat.messages
  const user: CoachMessage = { id: crypto.randomUUID(), role: 'user', text: question.trim().slice(0, 1200), context, at: Date.now() }
  keepChat({ ...chat, messages: [...history, user] })
  const token = crypto.randomUUID(), abort = new AbortController()
  useCoach.setState({ running: { chat: chat.id, token, abort, stage: 'analysis', draft: '', thinking: '' } })
  const set = (patch: Partial<Running>) => useCoach.setState(state => state.running?.token === token ? { running: { ...state.running, ...patch } } : {})
  try {
    let answer
    try {
      answer = await runCoach({ context: user.context, question: user.text, mode: chat.mode, history, settings: useLab.getState().settings[0].llm,
        token, force, signal: abort.signal, stage: stage => set({ stage }), progress: (draft, thinking) => set({ draft, thinking }) })
    } catch (error) {
      if (!abort.signal.aborted) answer = factsAnswer(positionFacts(user.context, chat.mode), chat.mode, String(error))
    }
    if (answer && !abort.signal.aborted) {
      const recent = useLab.getState().coachChats.find(row => row.id === chat.id)
      if (recent?.messages.at(-1)?.id === user.id) keepChat({ ...recent, messages: [...recent.messages, {
        id: crypto.randomUUID(), role: 'assistant', text: answer.explanation, answer, context: user.context, at: Date.now(),
      }] })
    }
  } finally {
    if (useCoach.getState().running?.token === token) useCoach.setState({ running: undefined })
  }
}

// React escapes all fragments. Links, images and raw HTML from a local model remain text.
function Markdown({ text }: { text: string }) {
  const inline = (line: string) => line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> :
      part.startsWith('`') && part.endsWith('`') ? <code key={i}>{part.slice(1, -1)}</code> : part)
  return <div className="coach-markdown">{text.split('\n').filter(Boolean).map((line, i) => /^[-*] /.test(line) ?
    <p key={i}>• {inline(line.slice(2))}</p> : /^#{1,4}\s/.test(line) ? <h4 key={i}>{inline(line.replace(/^#+\s*/, ''))}</h4> : <p key={i}>{inline(line)}</p>)}</div>
}

export function AiCoachPage() {
  return <><PageHeader title="ИИ-тренер" subtitle="Локальный диалог о шахматах. Варианты и источники привязаны к позиции." />
    <CoachWorkspace context={useCoach(state => state.context)} standalone /></>
}

export function AiCoachDrawer() {
  const view = useCoach()
  const route = useLab(state => state.route)
  useEffect(() => {
    if (!view.open || route === 'aiCoach') return
    const value = contexts.get(route)
    if (value && view.from !== route) useCoach.setState({ context: value, from: route })
  }, [route, view.open, view.from])
  if (!view.open || route === 'aiCoach' || view.from !== route && !contexts.has(route)) return null
  return createPortal(<aside className="coach-drawer panel" aria-label="Панель ИИ-тренера" style={{ '--coach-width': view.width + 'px' } as React.CSSProperties}>
    <div className="coach-resize" role="separator" aria-label="Ширина чата" tabIndex={0}
      onKeyDown={e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') useCoach.setState({ width: Math.max(310, Math.min(680, view.width + (e.key === 'ArrowLeft' ? 20 : -20))) }) }}
      onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={e => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) useCoach.setState({ width: Math.max(310, Math.min(680, innerWidth - e.clientX)) })
      }} />
    <div className="row between"><h2><BrainCircuit size={17} /> ИИ-тренер</h2><IconButton title="Свернуть тренера" action={() => useCoach.setState({ open: false })}><X size={16} /></IconButton></div>
    <CoachWorkspace context={view.context} />
  </aside>, document.querySelector('.app') ?? document.body)
}

function CoachWorkspace({ context, standalone = false }: { context: CoachContext; standalone?: boolean }) {
  const { coachChats, go, remove } = useLab()
  const { selected, running, prompt } = useCoach()
  const settings = useLab(state => state.settings[0].llm)
  const [question, setQuestion] = useState('')
  const [editing, setEditing] = useState<string>()
  const [renaming, rename] = useState(false)
  const [clear, setClear] = useState(false)
  const [preview, setPreview] = useState<{ context: CoachContext; line: Candidate; squares: string[]; arrows?: [string,string][] }>()
  const [comparing, setComparing] = useState<{ context: CoachContext; lines: Candidate[] }>()
  const scroll = useRef<HTMLDivElement>(null)
  const selectionKey = standalone ? 'standalone' : context.scope
  const selection = selected[selectionKey]
  const chat = selection === '' ? undefined : selectedChat(context, coachChats, selection) ?? (standalone ? coachChats[0] : undefined)
  const chosenContext = chat?.pinned ?? (standalone && chat?.scope !== context.scope ? chat?.messages.at(-1)?.context : undefined) ?? context
  const live = running?.chat === chat?.id ? running : undefined
  const change = (patch: Partial<CoachChat>) => keepChat({ ...(chat ?? createChat(context, selectionKey)), ...patch })
  const send = (value: string) => {
    if (!value.trim() || running || settings.provider === 'off') return
    const active = chat ?? createChat(context, selectionKey)
    void ask(/разбор (?:этой |всей )?партии|разбери партию/i.test(value) && chosenContext.gameId ? { ...active, mode: 'review' } : active,
      chosenContext, value, editing)
    setQuestion(''); setEditing(undefined)
  }
  useEffect(() => {
    if (prompt) { setQuestion(prompt); setEditing(undefined); useCoach.setState({ prompt: '' }) }
  }, [prompt])
  useEffect(() => {
    scroll.current?.scrollTo({ top: scroll.current.scrollHeight })
  }, [chat?.id, chat?.messages.length, live?.draft])
  const questions = context.training ? trainingQuestions : context.openingId ? openingQuestions : commonQuestions
  const list = standalone ? coachChats : coachChats.filter(row => row.scope === context.scope)
  const lastUser = chat?.messages.findLast(message => message.role === 'user')
  return <div className={'coach-workspace ' + (standalone ? 'coach-standalone' : '')}>
    <div className="coach-toolbar row wrap">
      <Field label="Диалог"><select value={chat?.id ?? ''} onChange={e => {
        useCoach.setState(s => ({ selected: { ...s.selected, [selectionKey]: e.target.value } })); setEditing(undefined)
      }}><option value="">Новый диалог</option>{list.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}</select></Field>
      <Field label="Режим"><select value={chat?.mode ?? (context.training ? 'guided' : context.openingId ? 'opening' : 'quick')}
        onChange={e => change({ mode: e.target.value as CoachMode })}>{modes.map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
      <div className="row">
        <IconButton title="Новый диалог" action={() => { createChat(context, selectionKey); setQuestion(''); setEditing(undefined) }}><Plus size={16} /></IconButton>
        <IconButton title="Переименовать диалог" disabled={!chat} action={() => rename(true)}><Pencil size={15} /></IconButton>
        <IconButton title={chat?.pinned ? 'Открепить позицию' : 'Закрепить позицию'} action={() => change({ pinned: chat?.pinned ? undefined : chosenContext })}><Pin size={15} /></IconButton>
        {!standalone && <button className="text-button" onClick={() => {
          useCoach.setState(state => ({ selected: { ...state.selected, standalone: chat?.id ?? '' } }))
          go('aiCoach')
        }}>Развернуть <ChevronRight size={14} /></button>}
      </div>
    </div>
    <div className="coach-context row between"><small>{chosenContext.label} · полуход {chosenContext.ply ?? chosenContext.moves.length}{chat?.pinned ? ' · закреплена' : ''}</small>
      {chat?.messages.length ? <button className="text-button" disabled={Boolean(live)} onClick={() => setClear(true)}>Очистить</button> : null}</div>
    <div className="segmented coach-provider" aria-label="Уровень тренера">{([['smart','Smart'],['ai','AI'],['hybrid','Hybrid'],['off','Выключен']] as [CoachProvider,string][]).map(([id,label]) =>
      <button key={id} aria-pressed={settings.provider === id} className={settings.provider === id ? 'selected' : ''} onClick={() =>
        useLab.getState().patchSettings({ llm: { ...settings, provider: id } })}>{label}</button>)}</div>
    <div className="coach-scroll" ref={scroll} role="log">
      {!chat?.messages.length && <div className="coach-starter"><h3>О чём спросить</h3><div className="row wrap">
        {questions.map(q => <button key={q} className="secondary" disabled={Boolean(running)} onClick={() => send(q)}>{q}</button>)}</div></div>}
      {chat?.messages.map((message, index) => <div className={'coach-message ' + message.role} key={message.id}>
        <div className="row between"><small>{message.role === 'user' ? 'Вы' : message.answer?.provider === 'model' ? 'AI Coach · комментарий модели' : 'Smart Coach · шахматные факты'} · полуход {message.context.ply ?? message.context.moves.length}</small>
          <div className="row">
            {message.role === 'user' && <IconButton title="Редактировать вопрос" disabled={Boolean(running)} action={() => { setEditing(message.id); setQuestion(message.text) }}><Pencil size={13} /></IconButton>}
            <IconButton title="Копировать сообщение" action={() => void copyText(message.text).catch(reason => useLab.getState().notify(String(reason), 'error'))}><Clipboard size={13} /></IconButton>
          </div>
        </div>
        <Markdown text={message.text} />
        <button className="text-button" onClick={() => analyse(message.context.start, message.context.moves, message.context.ply, message.context.gameId)}>К позиции сообщения</button>
        {message.answer && <>
          <div className="coach-candidates">{message.answer.candidates.map(line => <button className="coach-line" key={line.id}
            onClick={() => setPreview({ context: message.context, line, squares: [...message.answer!.squares, ...(message.answer!.figures ?? [])], arrows: message.answer!.arrows })}>
            <strong>{line.san[0]}</strong><span>{line.score ?? 'Упражнение'}{line.loss != null ? ' · потеря ' + line.loss + ' сп.' : ''}</span>
            {line.maiaRank != null && <small>Maia №{line.maiaRank}{line.maiaProbability == null ? '' : ' · ' +
              (line.maiaProbability * 100).toFixed(1) + '% по модели'} · {line.naturalness ?? 'ранг модели'}
              {line.styleFit == null ? '' : ' · характер ' + line.styleFit}</small>}
            <ChevronRight size={14} /></button>)}</div>
          {message.answer.candidates.length > 1 && <button className="text-button" onClick={() => setComparing({ context: message.context, lines: message.answer!.candidates })}>Сравнить продолжения</button>}
          {message.answer.facts.length > 0 && <details className="coach-facts"><summary>Источники · {message.answer.facts.length}</summary>
            {message.answer.facts.map(fact => <div key={fact.id}><small className="tag">{sources[fact.source]}</small> {fact.statement}
              {/^review-\d+$/.test(fact.id) && <button className="text-button" onClick={() => analyse(message.context.start, message.context.moves, Number(fact.id.split('-')[1]), message.context.gameId)}>К ходу</button>}
              {/^review-exercise-\d+$/.test(fact.id) && message.context.gameId &&
                <button className="text-button" onClick={() => openMistake(message.context.gameId!, Number(fact.id.split('-').at(-1)))}>Решить упражнение</button>}
            </div>)}</details>}
          {message.answer.warnings.map((text, i) => <p key={i} className="muted small">{text}</p>)}
          {message.answer.provider !== 'model' && settings.provider !== 'off' && chat.messages[index - 1]?.role === 'user' &&
            <button className="text-button" disabled={Boolean(running)} onClick={() => void ask(chat, message.context, chat.messages[index - 1].text, undefined, 'ai')}>Объяснить подробнее с ИИ</button>}
          {message.answer.training.map(text => <p key={text} className="small">{text}</p>)}
          {message.answer.thinking && <details><summary>Диагностика thinking</summary><p>{message.answer.thinking}</p></details>}
          <div className="row wrap">{message.answer.followUps.map(text => <button className="text-button" disabled={Boolean(running)} key={text} onClick={() => setQuestion(text)}>{text}</button>)}</div>
        </>}
      </div>)}
      {live && <div className="coach-message coach-stream" aria-live="polite"><small>{stages[live.stage]}</small>
        {live.draft && <><small className="muted"> · черновик до проверки</small><Markdown text={live.draft} /></>}
        {live.thinking && <details><summary>Диагностика thinking</summary><p>{live.thinking}</p></details>}</div>}
    </div>
    <form className="coach-compose stack" onSubmit={event => { event.preventDefault(); send(question) }}>
      <textarea aria-label="Вопрос тренеру" value={question} maxLength={1200} placeholder="Например, что изменится после Nf3?"
        onChange={event => setQuestion(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send(question) }
        }} />
      <div className="row between">
        {live ? <button type="button" className="secondary" onClick={stopCoach}><Square size={14} /> Отменить генерацию</button> :
          <button className="primary" disabled={settings.provider === 'off' || Boolean(running) || !question.trim()}>{editing ? 'Сохранить и спросить' : 'Спросить'}</button>}
        {lastUser && !live && <button type="button" className="text-button" disabled={Boolean(running)} onClick={() => void ask(chat!, lastUser.context, lastUser.text, lastUser.id)}>Повторить ответ</button>}
      </div>
    </form>
    {preview && <CoachPreview key={preview.line.id} {...preview} close={() => setPreview(undefined)} />}
    {comparing && <CoachCompare context={comparing.context} lines={comparing.lines} close={() => setComparing(undefined)} />}
    {renaming && chat && <RenameChat title={chat.title} save={title => { change({ title }); rename(false) }} close={() => rename(false)} />}
    {clear && chat && <Dialog title="Очистить диалог?" close={() => setClear(false)}><div className="modal-body row wrap">
      <button className="secondary" onClick={() => { keepChat({ ...chat, messages: [] }); setClear(false) }}>Очистить сообщения</button>
      <button className="text-button" onClick={() => { remove('coachChats', chat.id); setClear(false) }}>Удалить диалог</button></div></Dialog>}
  </div>
}

function RenameChat({ title, save, close }: { title: string; save: (title: string) => void; close: () => void }) {
  const [name, set] = useState(title)
  return <Dialog title="Название диалога" close={close}><form className="modal-body stack" onSubmit={e => { e.preventDefault(); if (name.trim()) save(name.trim()) }}>
    <Field label="Название"><input maxLength={80} value={name} onChange={e => set(e.target.value)} /></Field>
    <button className="primary" disabled={!name.trim()}>Сохранить</button></form></Dialog>
}

function CoachPreview({ context, line, squares, arrows, close }: {
  context: CoachContext; line: Candidate; squares: string[]; arrows?: [string, string][]; close: () => void
}) {
  const [at, set] = useState(0)
  const [flip, turn] = useFlip()
  const [confirm, show] = useState(false)
  const base = context.moves.slice(0, context.ply ?? context.moves.length)
  const board = useMemo(() => lineAt({ ...context, moves: [...base, ...line.uci.slice(0, at)], ply: undefined }), [context, at, line])
  const state = useLab()
  const live = state.games.find(row => row.id === context.gameId)
  const sourceFen = lineAt(context).fen()
  const matches = (game: Game) => game.fen === context.start && game.plies.length === base.length &&
    game.plies.every((ply, index) => ply.uci === base[index]) && gameBoard(game).fen() === sourceFen
  const canApply = live && state.active === live.id && state.route === 'game' && live.viewPly == null && !live.paused &&
    !live.outcome && !live.future.length && !engineOwnsTurn(live) && matches(live)
  function playSuggested() {
    const current = useLab.getState()
    const game = current.games.find(row => row.id === context.gameId)
    if (!game || current.active !== game.id || current.route !== 'game' || game.viewPly != null || game.paused || game.outcome ||
      game.future.length || engineOwnsTurn(game) || !matches(game)) {
      current.notify('Позиция изменилась или у партии есть отменённые ходы. Создайте ветку.', 'error')
      return
    }
    const next = moveGame(game, line.uci[0], Date.now(), game.manualTurn || game.manualBoth ? 'override' : 'player')
    if (next.plies.length === game.plies.length + 1) current.updateGame(next)
    close()
  }
  return <Dialog title="Предпросмотр варианта" close={close}><div className="modal-body stack coach-preview">
    <Board fen={board.fen()} flip={flip} last={line.uci[at - 1]}
      arrows={at === 0 ? [[line.uci[0].slice(0,2), line.uci[0].slice(2,4)] as const, ...(arrows ?? [])].filter(([a,b], i, rows) =>
        rows.findIndex(([x,y]) => a === x && b === y) === i).map(([from,to]) => ({ startSquare: from, endSquare: to, color: '#68e0bb' })) : []}
      marked={at === 0 ? Object.fromEntries(squares.map(key => [key, { boxShadow: 'inset 0 0 0 3px #dda95f' }])) : undefined} />
    <BoardNav current={at} last={line.uci.length} navigate={set} flip={turn} />
    <div className="row wrap">{line.san.map((san, i) => <button className="secondary" key={i} onClick={() => set(i + 1)}>{san}</button>)}</div>
    <div className="row wrap">
      <button className="primary" onClick={() => { analyse(context.start, [...base, ...line.uci], base.length + at); close() }}>Новая вкладка анализа</button>
      <button className="secondary" onClick={() => { state.runGame(lineGame(context, line, 1, live)); close() }}><GitBranch size={15} /> Создать ветку</button>
      {canApply && !confirm && <button className="text-button" onClick={() => show(true)}>Сыграть предложенный ход</button>}
      {canApply && confirm && <button className="secondary" onClick={playSuggested}><Check size={15} /> Подтвердить {line.san[0]}</button>}
    </div></div></Dialog>
}

function lineGame(context: CoachContext, line: Candidate, count: number, game?: Game) {
  const base = context.moves.slice(0, context.ply ?? context.moves.length)
  const original = game && game.fen === context.start && base.every((uci,i) => game.plies[i]?.uci === uci)
  let result = original ? forkGame(game, base.length, 'Тренер · ' + line.san[0]) : newGame({ ...defaultConfig, minutes: 0 }, context.start)
  if (!original) for (const uci of base) result = moveGame({ ...result, paused: false }, uci)
  for (const uci of line.uci.slice(0, count)) result = moveGame({ ...result, paused: false }, uci)
  return { ...pause(result), title: 'Тренер · ' + line.san[0], unrated: true }
}

function CoachCompare({ context, lines, close }: { context: CoachContext; lines: Candidate[]; close: () => void }) {
  const [left, setLeft] = useState(lines[0].id)
  const [right, setRight] = useState(lines[1].id)
  return <Dialog title="Сравнение рекомендаций" close={close}><div className="modal-body stack">
    {([[left, setLeft, 'Первый ход'],[right, setRight, 'Второй ход']] as const).map(([id, set, label]) =>
      <Field key={label} label={label}><select value={id} onChange={e => set(e.target.value)}>
        {lines.map(line => <option key={line.id} value={line.id}>{line.san.join(' ')} {line.score}</option>)}</select></Field>)}
    <button className="primary" disabled={left === right} onClick={() => {
      const store = useLab.getState()
      const original = store.games.find(game => game.id === context.gameId)
      const choices = [left,right].map(id => lines.find(line => line.id === id)!)
      const pair = choices.map(line => lineGame(context, line, line.uci.length, original))
      pair.forEach(game => store.put('games', game))
      useLab.setState({ comparison: [pair[0].id, pair[1].id] }); store.go('compare'); close()
    }}>Сравнить на двух досках</button>
  </div></Dialog>
}

import { useEffect, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { Activity, BrainCircuit, Cpu, FolderOpen, Gauge, Plus, Power, RotateCcw, Terminal, Trash2 } from 'lucide-react'
import { play, replay, START } from '../core/chess'
import { localEngine, stopCalculations, stopEngine, type Channel } from '../core/engine'
import { pause } from '../core/game'
import { interruptGame } from '../core/game-runtime'
import { ollama } from '../core/llm'
import { getEngineEntries, useLab } from '../core/store'
import type { EngineEntry, LlmSettings, UciOption, UciValue } from '../core/types'
import { Dialog, Empty, Field, NumberField, PageHeader, Toggle, useFile } from '../ui/common'
import { EngineCatalogPanel, EngineStoragePanel, engineCategory, refreshEngineInventory, sizeLabel } from './EngineResources'
import { OllamaPanel } from './OllamaPanel'
import { characterSupport } from '../core/personalities'
import { strengthSettings } from '../core/difficulty'
import { calibrationSummary } from '../core/opponent-lab'

const catalog: Record<string, string> = {
  stockfish: 'Подходит для тактической проверки и игры с регулируемой силой.',
  maia: 'Воспроизводит типичные ходы игроков пяти рейтинговых групп.',
  leela: 'Альтернатива для анализа на видеокарте NVIDIA.',
  maia3: 'Показывает, какие ходы человек скорее заметит при данном уровне модели.',
  rodent: 'Подходит для сравнения характеров с нативными настройками атаки, оценки и дебютной книги.',
  plenty: 'Движок для практики и анализа с ограничением времени и глубины.',
  berserk: 'Движок для проверки вариантов и игры с фиксированным бюджетом.',
  reckless: 'CPU-движок для сравнения поисковых линий и контрольных матчей.',
}
const controlled = /^(threads|hash|multipv|ponder|uci_chess960|weightsfile|backend)$/i
const initial = '8/5k2/8/8/3K4/8/4Q3/8 w - - 0 1'
type Diagnostics = {
  active: { channel: string; engine: string; pid?: number; elapsedMs: number; threads: number; hash: number; depth?: number; nodes?: number; nps?: number; stage: string }[];
  idle: { engine: string; pid: number; hash: number; gpu: boolean; idleSeconds: number }[];
  log: { channel: string; direction: string; message: string }[]; gpuReserved: boolean
}
function available(row: EngineEntry) { return row.id === 'stockfish' || row.id === 'maia' || Boolean(row.exe) }
function supports(row: EngineEntry, name: string) {
  return (row.diagnostic?.identity?.options.map(option => option.name) ?? row.protocolOptions ?? []).some(option => option.toLowerCase() === name.toLowerCase())
}

export function EngineHub() {
  const state = useLab()
  const entries = getEngineEntries(state)
  const [id, choose] = useState('stockfish')
  const pane = state.enginePane ?? 'library'
  const show = (enginePane: string) => useLab.setState({ enginePane })
  const [filter, setFilter] = useState('')
  const [category, setCategory] = useState('')
  const [favorites, setFavorites] = useState(false)
  const [feature, setFeature] = useState('')
  const [busy, setBusy] = useState('')
  const [batch, setBatch] = useState('')
  const cancelled = useRef(false)
  const [report, setReport] = useState<Diagnostics>()
  const [logChannel, setLogChannel] = useState('')
  const [adding, add] = useState(false)
  const [path, setPath] = useState('')
  const [label, setLabel] = useState('')
  const filtered = entries.filter(row => (!category || row.category === category || category === 'Lightweight' && row.category === 'Classic' && (row.bytes ?? Infinity) <= 32_000_000) &&
    (!favorites || row.favorite) &&
    (!feature || (feature === 'CPU' ? row.adapter !== 'leela' : feature === 'GPU' ? row.adapter === 'leela' :
      feature === 'small' ? (row.bytes ?? Infinity) <= 10_000_000 : feature === 'fast' ? (row.startupMs ?? Infinity) <= 100 :
        feature === 'strength' ? ['maia', 'maia3', 'stockfish'].includes(row.id) || supports(row, 'UCI_Elo') || supports(row, 'Skill Level') :
          supports(row, feature))) &&
    [row.name, row.id, row.version, row.license].some(value => value?.toLowerCase().includes(filter.trim().toLowerCase())))
    .sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)))
  const selected = filtered.find(row => row.id === id) ?? filtered[0]
  const calibration = state.calibrations.find(row => row.id === 'calibration-' + selected?.id && row.engineVersion === (selected?.version ?? selected?.name))
  const timing = calibrationSummary(calibration)
  const patch = (row: EngineEntry, changes: Partial<EngineEntry>) => state.put('engineEntries', { ...row, ...changes,
    diagnostic: changes.diagnostic ?? (changes.options || changes.exe || changes.weights ?
      { at: row.diagnostic?.at ?? Date.now(), identity: row.diagnostic?.identity, invalidated: 'Изменены файлы или параметры запуска.' } : row.diagnostic) })
  useEffect(() => {
    if (!isTauri()) return
    let active = true
    const read = () => void invoke<Diagnostics>('engine_diagnostics').then(value => { if (active) setReport(value) }).catch(() => undefined)
    read()
    const timer = setInterval(read, pane === 'diagnostics' ? 320 : 1200)
    return () => { active = false; clearInterval(timer) }
  }, [pane])
  function error(reason: unknown) { state.notify(String(reason), 'error') }
  function register(exe: string, name = '') {
    if (!/^(?:[a-z]:[\\/]|\/)/i.test(exe) || !/\.exe$/i.test(exe)) { error('Укажите абсолютный путь к EXE.'); return }
    const id = crypto.randomUUID()
    state.put('engineEntries', { id, name: name || exe.split(/[\\/]/).at(-1)!.replace(/\.exe$/i, ''), exe, adapter: 'uci', options: {}, disabled: false })
    choose(id); add(false); setPath(''); setLabel('')
  }
  async function file(row?: EngineEntry, directory?: boolean, weights?: boolean) {
    try {
      const filter = weights ? [{ name: 'Нейросетевые веса', extensions: ['gz', 'bin', 'pt', 'onnx'] }] : [{ name: 'UCI-движок', extensions: ['exe'] }]
      const folder = directory ? await open({ directory: true, multiple: false }) : undefined
      if (directory && typeof folder !== 'string') return
      const path = await open({ defaultPath: typeof folder === 'string' ? folder : undefined, multiple: false, filters: filter })
      if (typeof path !== 'string') return
      if (row) patch(row, weights ? { weights: path, diagnostic: undefined } : { exe: path, disabled: false, diagnostic: undefined })
      else register(path)
    } catch (reason) { error(reason) }
  }
  async function stop(row: EngineEntry) {
    await localEngine.restart(row.id)
  }
  const importRodent = useFile('.txt,text/plain', text => {
    if (!selected) return
    const options = { ...selected.options }
    const available = selected.diagnostic?.identity?.options ?? []
    let count = 0
    for (const line of text.split(/\r?\n/)) {
      const match = /^setoption name (.+?) value (.+)$/i.exec(line.trim())
      if (!match) continue
      const opt = available.find(opt => opt.name.toLowerCase() === match[1].toLowerCase())
      if (!opt || opt.kind === 'button' || controlled.test(opt.name)) continue
      const value = match[2].trim()
      if (opt.kind === 'spin' && !/^-?\d+$/.test(value) || opt.kind === 'combo' && !opt.choices.includes(value)) continue
      options[opt.name] = opt.kind === 'spin' ? Number(value) : opt.kind === 'check' ? /^(true|1)$/i.test(value) : value
      count++
    }
    if (!count) { error('Файл не содержит поддерживаемых параметров Rodent V.'); return }
    patch(selected, { options })
    state.notify('Параметры характера Rodent V: ' + count)
  })
  function stopTask(channel: string) {
    if (channel.startsWith('game:')) {
      const game = state.games.find(game => 'game:' + game.id === channel)
      if (game) { interruptGame(game.id); state.updateGame(pause(game)); return }
    }
    stopEngine(channel as Channel)
  }
  async function diagnose(row: EngineEntry, action?: UciOption, queued = false) {
    const check = action ? { ...row, options: { ...row.options, [action.name]: true } } : row
    if (!queued) cancelled.current = false
    setBusy(row.id)
    try {
      const result = []
      const entry = row.id === 'stockfish' || row.id === 'maia' ? check : check.exe ? check : undefined
      for (const [fen, moves] of [[START, []], [initial, []], [initial, ['e2e5', 'f7f8']]] as [string, string[]][]) {
        if (cancelled.current) return
        const board = replay(fen, moves)
        const run = await localEngine.search('diagnostic', { fen, moves, depth: 8, timeMs: 380, multiPv: 2, threads: 1, hash: 24,
          engine: row.id, entry, priority: queued ? 5 : 1 }, false)
        if (!run.bestMove || !play(board, run.bestMove)) throw Error('Движок не вернул легальный ответ.')
        result.push(run)
      }
      const fingerprints = await invoke<Record<string,string>>('engine_fingerprints', { entries: [row] })
      if (cancelled.current) return
      if (!fingerprints[row.id]) throw Error('Контрольная сумма файлов движка недоступна.')
      useLab.setState(s => ({ engineFingerprints: { ...s.engineFingerprints, ...fingerprints } }))
      patch(row, { removed: false, diagnostic: { at: Date.now(), identity: result[0].identity, fingerprint: fingerprints[row.id], moves: result.map(row => row.bestMove!) },
        startupMs: result[0].reused ? row.startupMs : result[0].startupMs })
    } catch (reason) {
      if (!String(reason).includes('cancelled')) patch(row, { diagnostic: { at: Date.now(), identity: row.diagnostic?.identity, error: String(reason) } })
    } finally { setBusy('') }
  }
  async function diagnoseAll() {
    cancelled.current = false
    const queue = entries.filter(row => available(row) && !row.disabled)
    for (const [index,row] of queue.entries()) {
      if (cancelled.current) break
      setBatch((index + 1) + '/' + queue.length + ' · ' + row.name)
      await diagnose(row, undefined, true)
    }
    setBatch('')
  }
  return <><PageHeader title="Движки" subtitle="Локальная библиотека UCI, ресурсы и подключение Ollama">
    <button className="secondary" onClick={() => state.go('opponents')}>Лаборатория соперников</button>
    <button className="secondary" disabled={!isTauri() || Boolean(batch || busy)} onClick={() => void diagnoseAll()}>Проверить все движки</button>
    {batch && <span role="status">{batch}</span>}
    {(batch || busy) && <button className="text-button" onClick={() => { cancelled.current = true; localEngine.cancel('diagnostic') }}>Остановить диагностику</button>}
    <button className="secondary" onClick={stopCalculations}><Power size={16} /> Остановить вычисления</button>
    <button className="primary" disabled={!isTauri()} onClick={() => add(true)}><Plus size={17} /> Подключить движок</button>
  </PageHeader>
    <div className="segmented below-small">{[['library','Библиотека'],['catalog','Каталог'],['diagnostics','Диагностика'],['storage','Ресурсы и хранилище'],['llm','Ollama']].map(([key,label]) =>
      <button className={pane === key ? 'selected' : ''} key={key} onClick={() => show(key)}>{label}</button>)}</div>
    {pane === 'library' && <div className="engine-hub-layout">
      <div className="engine-cards">
        <div className="panel stack">
          <Field label="Поиск движка"><input type="search" value={filter} onChange={e => setFilter(e.target.value)} /></Field>
          <Field label="Категория"><select value={category} onChange={e => setCategory(e.target.value)}><option value="">Все категории</option>
            {[...new Set(['Lightweight', ...entries.flatMap(row => row.category ? [row.category] : [])])].map(key => <option key={key} value={key}>{engineCategory(key)}</option>)}
          </select></Field>
          <Field label="Возможности"><select value={feature} onChange={e => setFeature(e.target.value)}>
            <option value="">Все возможности</option><option value="CPU">CPU</option><option value="GPU">GPU</option>
            <option value="small">До 10 МБ</option><option value="fast">Измеренный запуск до 100 мс</option><option value="strength">Настройка силы</option>
            <option value="MultiPV">MultiPV</option><option value="UCI_Chess960">Объявляет Chess960</option>
          </select></Field>
          <Toggle label="Только избранные" value={favorites} onChange={setFavorites} />
        </div>
        {!filtered.length && <Empty>По этим фильтрам движков нет.</Empty>}
        {filtered.map(row => {
        const Icon = row.adapter === 'leela' || row.adapter.startsWith('maia') ? BrainCircuit : Cpu
        return <button key={row.id} className="panel engine-card" aria-pressed={selected?.id === row.id} onClick={() => choose(row.id)}>
          <span className="section-icon"><Icon size={19} /></span><span><strong>{row.name}{row.favorite ? ' ★' : ''}</strong><small>{catalog[row.id] ?? engineCategory(row.category)}</small></span>
          <span className={'tag ' + ((row.diagnostic?.moves?.length || row.qualified && !row.diagnostic?.invalidated) && !row.disabled ? 'green' : '')}>
            {row.disabled ? 'Отключён' : row.diagnostic?.error ? 'Ошибка' :
              row.diagnostic?.moves?.length || row.qualified && !row.diagnostic?.invalidated ? 'Проверен' : available(row) ? 'Ожидает проверки' : 'Нет файла'}</span>
        </button>
      })}</div>
      {selected && <section className="panel stack engine-detail">
        <div className="row between"><h2>{selected.diagnostic?.identity?.name || selected.name}</h2><span className="tag">{selected.adapter === 'leela' ? 'GPU · CUDA' : 'CPU'}</span></div>
        {(selected.versions?.length ?? 0) > 1 && <Field label="Установленная версия"><select value={selected.version} disabled={Boolean(busy)}
          onChange={event => {
            const release = selected.versions?.find(row => row.version === event.target.value)
            if (release) {
              const next = { ...selected, ...release, options: {}, diagnostic: undefined }
              setBusy(selected.id)
              void stop(selected).then(() => diagnose(next)).catch(reason => { setBusy(''); error(reason) })
            }
          }}>{selected.versions?.map(row => <option value={row.version} key={row.version}>{row.version}</option>)}</select></Field>}
        <div className="row wrap"><span className="tag">UCI</span><span className="tag">{engineCategory(selected.category)}</span>
          {selected.version && <span className="tag">{selected.version}</span>}
          {selected.bytes != null && <span className="tag">{sizeLabel(selected.bytes)}</span>}
          {selected.startupMs != null && <span className="tag">Старт {selected.startupMs} мс</span>}
          {timing.wall != null && <span className="tag">Ответ в калибровке {timing.wall} мс</span>}
          {selected.license && <span className="tag">{selected.license}</span>}
          <button className="text-button" onClick={() => patch(selected, { favorite: !selected.favorite })}>{selected.favorite ? 'Убрать из избранного' : 'В избранное'}</button>
        </div>
        <p className="muted small">{catalog[selected.id] ?? (selected.category === 'Classic' ?
          'Для сравнения с классическими движками и игры с ограничениями поиска.' :
          'Доступен для партий и сравнения ходов при заданных ресурсах.')}</p>
        {selected.managed && <p className="muted small">{selected.diagnostic?.moves?.length || selected.qualified && !selected.diagnostic?.invalidated ?
          'Подтверждены анализ FEN, история ходов и легальный ответ.' : 'Проверьте движок перед первой партией.'}</p>}
        {selected.source && <a className="text-button" href={selected.source} target="_blank" rel="noreferrer">Официальный источник и лицензия</a>}
        {selected.diagnostic?.identity?.author && <small className="muted">{selected.diagnostic.identity.author}</small>}
        {selected.exe && <small className="muted mono engine-path">{selected.exe}</small>}
        {selected.weights && <small className="muted mono engine-path">{selected.weights}</small>}
        <div className="row wrap">
          {!selected.managed && <><button className="secondary" onClick={() => void file(selected)}>Выбрать EXE</button>
          <button className="text-button" onClick={() => void file(selected, true)}><FolderOpen size={15} /> Выбрать папку</button>
          <button className="text-button" onClick={() => void file(selected, false, true)}>Выбрать веса</button></>}
          <button className="text-button" onClick={() => void invoke('show_engine_folder', { id: selected.id, exe: selected.exe ?? null }).catch(error)}>Расположение файлов</button>
        </div>
        <details><summary>Индивидуальные лимиты</summary><div className="form-grid detail-body">
          <NumberField label="Потоки (0 — общий лимит)" value={selected.threadLimit ?? 0} min={0} max={32} onChange={v => patch(selected, { threadLimit: v })} />
          <NumberField label="Hash, МБ (0 — общий лимит)" value={selected.hashLimit ?? 0} min={0} max={4096} onChange={v => patch(selected, { hashLimit: v ? Math.max(16, v) : 0 })} />
          <Toggle label="Завершать процесс после поиска" value={Boolean(selected.oneShot)} onChange={oneShot => patch(selected, { oneShot })} />
        </div></details>
        {selected.weights && selected.adapter === 'uci' && <p className="small muted">Файл передаётся через UCI, если движок объявляет параметр EvalFile.</p>}
        {selected.id === 'rodent' && selected.diagnostic?.identity && <button className="secondary" onClick={importRodent}>Импортировать характер Rodent V</button>}
        <div className="row wrap">
          <button className="primary" disabled={!!busy || !available(selected) || selected.disabled} onClick={() => void diagnose(selected)}><Activity size={16} /> Проверить движок</button>
          <button className="secondary" disabled={!!busy || !available(selected) || selected.disabled} onClick={() => void stop(selected).then(() => diagnose(selected)).catch(error)}><RotateCcw size={16} /> Перезапустить</button>
        </div>
        <div className="row wrap">
          <button className="text-button" onClick={() => { if (!selected.disabled) void stop(selected).catch(error); patch(selected, { disabled: !selected.disabled }) }}>
            {selected.disabled ? 'Включить' : 'Отключить'}</button>
          <button className="text-button" disabled={!Object.keys(selected.options).length} onClick={() => patch(selected, { options: {} })}>Сбросить параметры</button>
          <button className="text-button" onClick={() => { setLogChannel(''); show('diagnostics') }}><Terminal size={15} /> Журнал UCI</button>
          {!['stockfish','maia'].includes(selected.id) && <button className="text-button danger" onClick={() => {
            void stop(selected).catch(error); patch(selected, { removed: true, disabled: true }); choose('stockfish')
          }}><Trash2 size={14} /> Удалить запись</button>}
        </div>
        {selected.diagnostic?.error && <p className="error">{selected.diagnostic.error}</p>}
        {selected.diagnostic?.invalidated && <p className="muted small">{selected.diagnostic.invalidated}</p>}
        <p className="small">{strengthSettings(selected, 2).method} · {characterSupport(selected, true)} · Калибровка {timing.n ?
          timing.n + ' замеров' : 'ещё не проведена'}</p>
        {(selected.qualified || selected.diagnostic?.moves) && <div className="subsection stack"><h3>Возможности UCI</h3>
          {selected.diagnostic?.moves && <span className="small">Легальные ответы · {selected.diagnostic.moves.join(' / ')} · {new Date(selected.diagnostic.at).toLocaleString('ru')}</span>}
          <div className="row wrap">{['MultiPV','UCI_Elo','Skill Level','SyzygyPath','UCI_Chess960'].map(name => <span className="tag" key={name}>{name} · {supports(selected, name) ? 'заявлен' : 'нет'}</span>)}</div></div>}
        {busy === selected.id && <p className="muted" role="status">Проверяем UCI, начальную позицию, FEN и историю ходов…</p>}
        {selected.diagnostic?.identity?.options.length ? <details><summary>Параметры UCI · {selected.diagnostic.identity.options.length}</summary>
          <div className="engine-options detail-body">{selected.diagnostic.identity.options.map(option => <EngineOption key={option.name} option={option}
            value={selected.options[option.name]} change={value => patch(selected, { options: { ...selected.options, [option.name]: value } })}
            run={() => void diagnose(selected, option)} busy={Boolean(busy || selected.disabled)} />)}</div></details> : null}
      </section>}
    </div>}
    {pane === 'diagnostics' && <div className="engine-hub-layout">
      <section className="panel stack"><h2><Gauge size={18} /> Ресурсы</h2>
        <div className="form-grid">{([['threads','Общий лимит потоков',1,32],['memory','Общий бюджет Hash, МБ',16,4096],['parallel','Одновременные задачи',1,8],['idleSeconds','Тёплый процесс, с',0,300]] as const).map(([key, label, min, max]) =>
          <NumberField key={key} label={label} min={min} max={max} value={state.settings[0].limits[key]} onChange={v => state.patchSettings({ limits: { ...state.settings[0].limits, [key]: v } })} />)}</div>
        <Toggle label="Продолжать партии в фоне" value={state.settings[0].backgroundGames} onChange={value => state.patchSettings({ backgroundGames: value })} />
        <p className="muted small">{report?.gpuReserved ? 'GPU зарезервирован локальным расчётом.' : 'GPU свободен от задач CHESS LAB.'}</p>
        <h3>Задачи</h3>
        {report?.active.length ? report.active.map(row => <div key={row.channel} className="record-line engine-task">
          <span><strong>{entries.find(e => e.id === row.engine)?.name ?? row.engine}</strong><small>{state.desks[0].tabs.find(tab => 'gameId' in tab && 'game:' + tab.gameId === row.channel)?.title ?? row.channel}</small></span>
          <span><small>{row.stage} · {Math.round(row.elapsedMs / 1000)} с · {row.threads} потоков · Hash {row.hash} МБ</small><small>
            {[row.pid && 'PID ' + row.pid, row.depth && 'глубина ' + row.depth, row.nodes != null && row.nodes + ' узлов', row.nps != null && row.nps + ' NPS'].filter(Boolean).join(' · ')}</small></span>
          <button className="text-button" onClick={() => stopTask(row.channel)}>Стоп</button>
        </div>) : <Empty>Активных задач нет.</Empty>}
        {!!report?.idle?.length && <><h3>Тёплый пул</h3>{report.idle.map(row =>
          <div className="record-line" key={row.pid}><span>{entries.find(entry => entry.id === row.engine)?.name ?? row.engine}</span>
            <small>PID {row.pid} · {row.idleSeconds} с · Hash {row.hash} МБ{row.gpu ? ' · GPU' : ''}</small></div>)}</>}
      </section>
      <section className="panel stack">
        <Field label="Журнал UCI"><select value={logChannel} onChange={e => setLogChannel(e.target.value)}><option value="">Все каналы</option>
          {[...new Set(report?.log.map(row => row.channel))].map(channel => <option key={channel}>{channel}</option>)}</select></Field>
        <pre className="uci-log">{report?.log.filter(row => !logChannel || row.channel === logChannel)
          .map(row => row.channel + ' ' + row.direction + ' ' + row.message).join('\n') || 'Запустите проверку, игру или анализ.'}</pre>
      </section>
    </div>}
    {pane === 'catalog' && <EngineCatalogPanel entries={entries} onInstall={async versions => {
      const installed = await refreshEngineInventory()
      for (const [id, version] of versions) {
        const row = installed.find(entry => entry.id === id)
        const release = row?.versions?.find(entry => entry.version === version)
        if (row && release) {
          const previous = entries.find(entry => entry.id === id)
          await stop(row)
          await diagnose({ ...row, ...previous, ...release, options: {}, disabled: false, removed: false, diagnostic: undefined })
        }
      }
    }} />}
    {pane === 'storage' && <EngineStoragePanel />}
    {pane === 'llm' && <OllamaPanel />}
    {adding && <Dialog title="Подключить UCI-движок" close={() => add(false)}><div className="modal-body stack">
      <Field label="Название движка"><input value={label} maxLength={80} onChange={e => setLabel(e.target.value)} /></Field>
      <Field label="Путь к EXE"><input className="mono" value={path} placeholder="C:\\Engines\\engine.exe" onChange={e => setPath(e.target.value)} /></Field>
      <div className="row wrap"><button className="secondary" onClick={() => void file(undefined, false, false)}>Выбрать EXE</button>
        <button className="primary" disabled={!path.trim()} onClick={() => register(path.trim(), label.trim())}>Подключить</button></div>
    </div></Dialog>}
  </>
}

function EngineOption({ option, value, change, run, busy }: {
  option: UciOption; value?: UciValue; change: (value: UciValue) => void; run: () => void; busy: boolean
}) {
  if (controlled.test(option.name)) return <span className="muted small">{option.name} · управляется адаптером</span>
  if (option.kind === 'button') return <button className="secondary" disabled={busy} onClick={run}>{option.name}</button>
  if (option.kind === 'check') return <Toggle label={option.name} value={Boolean(value ?? (option.default === 'true'))} onChange={change} />
  if (option.kind === 'spin') return <NumberField label={option.name} value={Number(value ?? option.default ?? 0)} min={option.min ?? -100000} max={option.max ?? 100000} onChange={change} />
  if (option.kind === 'combo') return <Field label={option.name}><select value={String(value ?? option.default ?? '')} onChange={e => change(e.target.value)}>
    {option.choices.map(choice => <option key={choice}>{choice}</option>)}</select></Field>
  return <Field label={option.name}><input value={String(value ?? option.default ?? '')} onChange={e => change(e.target.value)} /></Field>
}

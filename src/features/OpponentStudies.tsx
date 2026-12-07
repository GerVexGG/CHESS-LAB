import { useEffect, useRef, useState } from 'react'
import { Board, Empty, Field, NumberField, Toggle } from '../ui/common'
import { START, replay } from '../core/chess'
import { calibrationSummary, calibrate, cancelCalibration, newTournament, runTournament, stopTournament, strengthProfileText, tournamentPgn, tournamentTable, type CalibrationTier } from '../core/opponent-lab'
import { dated, imitationProfile, ownPlayer, playerNames, readArchive, studyPlayer } from '../core/opponent-study'
import { phases } from '../core/opponents'
import { exportFile, getEngineEntries, useLab } from '../core/store'
import type { OpponentProfile, PlayerSample, Tournament, TournamentOptions } from '../core/opponent-types'
import type { Game } from '../core/types'
import { matchStrength, roundStatus } from '../core/match-strength'
import { referenceProfiles, validationProfile, type ValidationSetup } from '../core/strength-profiles'
import { personalities } from '../core/personalities'
import { targetStrength } from '../core/difficulty'
import { availableOpponentEngine } from '../core/opponents'

export function PlayerSamples({ save }: { save: (row: OpponentProfile) => void }) {
  const store = useLab()
  const [source, setSource] = useState('files')
  const [local, setLocal] = useState<Game[]>([])
  const [player, setPlayer] = useState('')
  const [period, setPeriod] = useState(0)
  const [pace, setPace] = useState('')
  const [evaluate, setEvaluate] = useState(true)
  const [excluded, setExcluded] = useState<string[]>([])
  const [sample, setSample] = useState<PlayerSample>()
  const [problem, setProblem] = useState('')
  const [progress, setProgress] = useState('')
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  const sourceGames = source === 'files' ? local : store.games.filter(game => source === 'history' ? !game.imported && !game.unrated &&
    game.mode !== 'engines' && game.mode !== 'manual' && game.outcome : game.imported)
  const players = playerNames(sourceGames)
  const data = sourceGames.filter(game => {
    if (period && !(dated(game) >= Date.now() - period * 86400000)) return false
    const tc = /^(\d+)(?:\+(\d+))?$/.exec(game.headers?.TimeControl ?? '')
    const seconds = game.imported ? tc && Number(tc[1]) + 40 * Number(tc[2] ?? 0) : game.config.minutes * 60 + 40 * game.config.increment
    return !pace || typeof seconds === 'number' && seconds > 0 && (pace === 'blitz' ? seconds < 600 : seconds >= 600 && seconds < 3600)
  })
  async function load(files: File[]) {
    if (!files.length) return
    setProblem(''); setSample(undefined); setProgress('Читаем PGN…')
    try {
      const incoming: Game[] = []
      if (files.length > 16 || [...files].reduce((sum, file) => sum + file.size, 0) > 48_000_000) throw Error('За один раз можно выбрать до 16 файлов общим размером до 48 МБ.')
      for (const file of files) incoming.push(...await readArchive(await file.text()))
      setLocal(incoming); setExcluded([]); setPlayer(playerNames(incoming)[0] ?? '')
    } catch (error) { setProblem(String(error)) } finally { setProgress('') }
  }
  async function analyze() {
    const abort = new AbortController()
    controller.current = abort
    setProblem(''); setProgress('Извлекаем ходы и структуру…'); setSample(undefined)
    try {
      setSample(await studyPlayer(data.filter(game => !excluded.includes(game.id)), source === 'history' ? ownPlayer : player,
        { evaluate, signal: abort.signal, progress: setProgress }))
    } catch (error) { if (!abort.signal.aborted) setProblem(String(error)) }
    finally { setProgress(''); controller.current = null }
  }
  return <div className="opponent-columns">
    <section className="panel stack">
      <h2>Создать соперника по партиям</h2>
      <Field label="Источник партий"><select value={source} onChange={event => {
        setSource(event.target.value); setExcluded([]); setPlayer(''); setSample(undefined)
      }}><option value="files">PGN-файлы</option><option value="history">Мои партии</option><option value="archive">Импортированные партии в истории</option></select></Field>
      {source === 'files' && <Field label="Файлы PGN"><input type="file" accept=".pgn,.txt" multiple disabled={Boolean(progress)}
        onChange={event => { void load(Array.from(event.target.files ?? [])); event.currentTarget.value = '' }} /></Field>}
      {source !== 'history' && <Field label="Шахматист"><select value={player} onChange={event => { setPlayer(event.target.value); setSample(undefined) }}>
        <option value="">Выберите игрока</option>{players.map(name => <option key={name}>{name}</option>)}</select></Field>}
      <div className="form-grid">
        <Field label="Период"><select value={period} onChange={event => { setPeriod(Number(event.target.value)); setSample(undefined) }}>
          <option value={0}>Весь архив</option><option value={30}>Последний месяц</option><option value={90}>Последние три месяца</option>
          <option value={183}>Последние полгода</option><option value={365}>Последний год</option></select></Field>
        <Field label="Контроль времени"><select value={pace} onChange={event => { setPace(event.target.value); setSample(undefined) }}>
          <option value="">Все контроли</option><option value="blitz">Блиц</option><option value="rapid">Рапид</option></select></Field>
      </div>
      <details><summary>Выбор партий · {data.filter(game => !excluded.includes(game.id)).length}</summary>
        {data.slice(0, 300).map(game => <label className="opponent-sample-row" key={game.id}><input type="checkbox"
          checked={!excluded.includes(game.id)} onChange={event => {
            const checked = event.target.checked
            setExcluded(rows => checked ? rows.filter(id => id !== game.id) : [...rows, game.id]); setSample(undefined)
          }} /><span>{game.headers?.White && game.headers.Black ? game.headers.White + ' — ' + game.headers.Black : game.title ?? 'Локальная партия'}
          {' · '}{Number.isFinite(dated(game)) ? new Date(dated(game)).toLocaleDateString('ru') : 'дата неизвестна'}</span></label>)}</details>
      <Toggle label="Проверить до 30 ходов Stockfish" value={evaluate} onChange={setEvaluate} />
      <div className="row wrap">
        <button className="primary" disabled={Boolean(progress) || !data.length || source !== 'history' && !player}
          onClick={() => void analyze()}>Извлечь стиль</button>
        {controller.current && <button className="secondary" onClick={() => controller.current?.abort()}>Отменить анализ</button>}
      </div>
      {progress && <div className="muted" role="status">{progress}</div>}
      {problem && <p className="error" role="alert">{problem}</p>}
    </section>
    <section className="panel stack">
      <h2>Профиль выборки</h2>
      {sample ? <>
        <SampleDetails sample={sample} />
        <button className="primary" onClick={() => save(imitationProfile(sample, getEngineEntries(store).some(row => row.id === 'maia3' && row.exe && !row.disabled) ? 'maia3' : 'maia'))}>
          Создать имитацию</button>
      </> : <Empty>Загрузите архив или выберите партии из истории, чтобы увидеть статистику.</Empty>}
    </section>
  </div>
}

export function SampleDetails({ sample }: { sample: PlayerSample }) {
  return <div className="stack">
    <strong>{sample.label} · {sample.games} партий · {sample.moves} ходов игрока</strong>
    {(sample.games < 12 || sample.moves < 200) && <p className="game-state">Малая выборка. Профиль приближён к нейтральному и описывает только загруженные партии.</p>}
    <div className="record-line"><span>Шахи · взятия · доступные размены · развитие</span>
      <strong>{[sample.checks, sample.captures, sample.exchanges, sample.development].join(' / ')}</strong></div>
    <div className="record-line"><span>Время на ход</span><strong>{sample.averageSeconds == null ? 'Нет данных' : sample.averageSeconds.toFixed(1) + ' с · ' + sample.clockSamples + ' ходов'}</strong></div>
    <div className="record-line"><span>Пешечные структуры</span><strong>{sample.structure.map(row => row.name + ' ' + row.count).join(' · ') || 'Нет наблюдений'}</strong></div>
    {(['w','b'] as const).map(side => <div className="subsection stack" key={side}><h3>{side === 'w' ? 'Дебюты белыми' : 'Дебюты чёрными'} · {sample.byColor[side]} партий</h3>
      {sample.openings[side].length ? sample.openings[side].map(row => <div className="record-line" key={row.name}><span>{row.name}</span><strong>{row.games}</strong></div>) :
        <small className="muted">Нет совпадений с дебютным каталогом.</small>}</div>)}
    {Object.entries({ ...phases, advantage: 'Позиции с преимуществом', complex: 'Позиции с тактическими решениями' }).map(([key, label]) => {
      const result = sample.quality?.[key as keyof NonNullable<PlayerSample['quality']>]
      return <div className="record-line" key={key}><span>{label}</span><small>{result ?
        result.count + ' оценок · потеря ' + Math.round(result.averageLoss) + ' сп. · грубых ошибок ' + result.blunders :
        (sample.phases[key as keyof PlayerSample['phases']] ?? 0) + ' ходов · оценок нет'}</small></div>
    })}
  </div>
}

export function CalibrationPanel({ rows }: { rows: OpponentProfile[] }) {
  const saved = useLab(state => state.calibrations)
  const [ids, setIds] = useState<string[]>([])
  const [repeats, setRepeats] = useState(1)
  const [tier, setTier] = useState<CalibrationTier>('quick')
  const [running, setRunning] = useState('')
  const [problem, setProblem] = useState('')
  const stopped = useRef(false)
  useEffect(() => () => { stopped.current = true; cancelCalibration() }, [])
  const start = async () => {
    stopped.current = false; setProblem(''); setRunning('В очереди')
    try {
      for (const row of rows.filter(row => ids.includes(row.id))) {
        if (stopped.current) break
        try { await calibrate(row, repeats, info => setRunning(row.name + ' · ' + info), tier) }
        catch (error) { setProblem(previous => previous + row.name + ' · ' + String(error) + '\n') }
      }
    } finally { setRunning('') }
  }
  return <div className="opponent-columns">
    <section className="panel stack"><h2>Очередь калибровки</h2>
      <Field label="Этап калибровки"><select value={tier} disabled={Boolean(running)} onChange={event => setTier(event.target.value as CalibrationTier)}>
        <option value="quick">Быстрая · 4 позиции</option><option value="standard">Стандартная · 12 позиций</option><option value="extended">Расширенная · 12 позиций, два бюджета</option>
      </select></Field>
      <p className="muted small">Один поток и Hash 24 МиБ. Выберите этап и запустите вручную. Для продолжения незавершённого замера выберите прежние параметры.</p>
      <NumberField label="Повторы комплекта" value={repeats} min={1} max={5} onChange={setRepeats} />
      <div className="opponent-picker">{rows.map(row => <label key={row.id}><input type="checkbox" checked={ids.includes(row.id)} disabled={Boolean(running)}
        onChange={event => setIds(event.target.checked ? [...ids, row.id] : ids.filter(id => id !== row.id))} />{row.name}</label>)}</div>
      <div className="row wrap"><button className="primary" disabled={!ids.length || Boolean(running)} onClick={() => void start()}>Запустить калибровку</button>
        {running && <button className="secondary" onClick={() => { stopped.current = true; cancelCalibration() }}>Остановить очередь</button>}</div>
      {running && <p role="status">{running}</p>}{problem && <p className="error">{problem}</p>}
    </section>
    <section className="panel stack"><h2>Измерения</h2>
      {!saved.length && <Empty>Показатели появятся после первого законченного поиска.</Empty>}
      {saved.map(row => {
        const info = calibrationSummary(row)
        return <details key={row.id} open><summary>{row.name} · {info.n} замеров</summary><div className="detail-body stack small">
          <p>{row.model ?? 'Модель неизвестна'} · {row.strength ? [row.strength.unit, row.strength.min + '–' + row.strength.max].join(' ') : 'диапазон силы не объявлен'}
            {row.progress ? ' · этап ' + row.progress.completed + '/' + row.progress.planned : ''}</p>
          <p>Холодный / тёплый старт · {info.cold ?? '—'} / {info.warm ?? '—'} мс · ответ {info.wall ?? '—'} мс</p>
          <p>Скорость · {info.nps?.toLocaleString('ru') ?? '—'} узл./с · рабочая память {info.memory ? Math.round(info.memory / 1048576) + ' МиБ' : '—'}</p>
          <p>Потеря к Stockfish · {info.averageLoss ?? '—'} сп. · эндшпиль {info.endgameLoss ?? '—'} сп. · мат в один {info.tactical}/{info.tacticalTotal}</p>
          <p>Шахи · {info.checks} · взятия {info.captures} · размены {info.exchanges} · единственный ответ {info.stable}/{info.positions} позиций</p>
          <p>Из начальной позиции · {info.opening.join(', ') || '—'}</p>{row.error && <p className="error">{row.error}</p>}
        </div></details>
      })}
    </section>
  </div>
}

const tournamentInitial: Omit<TournamentOptions, 'participants'> = { mode: 'match', starts: 'standard', repeats: 1, depth: 7,
  timeMs: 220, minutes: 0, increment: 0, nodes: 0, threads: 1, hash: 32, parallel: 1, openingBook: false, maxPly: 100 }
const statuses = { queued: 'В очереди', running: 'В процессе', paused: 'Пауза', stopped: 'Остановлен', done: 'Завершён' }
export function TournamentPanel({ rows, validation = false }: { rows: OpponentProfile[]; validation?: boolean }) {
  const store = useLab()
  const [title, setTitle] = useState('Матч соперников')
  const [options, set] = useState(validation ? { ...tournamentInitial, mode: 'reference' as const, starts: 'varied' as const,
    repeats: 2, depth: 14, timeMs: 650, maxPly: 240 } : tournamentInitial)
  const [ids, select] = useState<string[]>([])
  const [id, choose] = useState('')
  const [roundId, selectRound] = useState('')
  const [problem, setProblem] = useState('')
  const entries = getEngineEntries(store).filter(availableOpponentEngine)
  const references = referenceProfiles(entries)
  const [reference, chooseReference] = useState('sf-1600')
  const [config, setConfig] = useState<ValidationSetup>({ engine: 'stockfish', target: 1200, character: '' })
  const [drafts, setDrafts] = useState<ValidationSetup[]>([])
  const tournaments = store.tournaments.filter(row => Boolean(row.options.validation) === validation)
  const tournament = tournaments.find(row => row.id === id) ?? tournaments[0]
  const measures = tournament?.options.participants.slice(1).map(profile => ({
    name: profile.name, result: matchStrength(tournament, profile.id, tournament.options.participants[0].id),
  })) ?? []
  const counts = tournament?.rounds.reduce((totals, round) => {
    totals[roundStatus(round)]++
    totals.retries += round.failures ?? 0
    return totals
  }, { natural: 0, limit: 0, failure: 0, unfinished: 0, pending: 0, retries: 0 })
  const chosenReference = references.find(item => item.id === reference) ?? references[0]
  const candidate = entries.find(entry => entry.id === config.engine)
  const applied = candidate ? targetStrength(candidate, config.target, false, { depth: options.depth, think: options.timeMs }) : undefined
  const picked = tournament?.rounds.find(round => round.id === roundId) ?? tournament?.rounds.find(round => round.game && !round.game.outcome) ?? tournament?.rounds[0]
  const capacity = options.mode === 'character' ? 1 : options.mode === 'match' ? 2 : 8
  const canStart = validation ? Boolean(chosenReference && (drafts.length || candidate)) :
    options.mode === 'character' ? ids.length === 1 : ids.length >= 2 && ids.length <= capacity
  const board = picked?.game ? replay(picked.fen, picked.game.plies.map(ply => ply.uci)) : null
  const rangeFields = [
    ['repeats','Пар со сменой цвета',1,64], ['depth','Лимит глубины',1,35], ['timeMs','Лимит хода, мс',40,30000],
    ['nodes','Лимит узлов UCI (0 — выключен)',0,100000000], ['minutes','Минут на сторону (0 — без часов)',0,60],
    ['increment','Добавление, с',0,60], ['threads','Потоки на расчёт',1,16], ['hash','Hash, МиБ',16,4096],
    ['parallel','Параллельных партий',1,4], ['maxPly','Лимит полуходов',4,300],
  ] as const
  function create() {
    setProblem('')
    try {
      const participants = validation && chosenReference ? [chosenReference, ...(drafts.length ? drafts : [config]).map(item => {
        const entry = entries.find(row => row.id === item.engine)
        if (!entry) throw Error('Проверяемый движок недоступен.')
        return validationProfile(entry, item)
      })] : ids.flatMap(id => rows.filter(row => row.id === id))
      const row = newTournament(title.trim() || 'Турнир', { ...options, participants, validation })
      store.put('tournaments', row); choose(row.id); selectRound('')
    } catch (error) { setProblem(String(error)) }
  }
  return <div className="opponent-columns">
    <section className="panel stack">
      <h2>{validation ? 'Новая серия калибровки силы' : 'Новый турнир'}</h2>
      <div className="form-grid">
        <Field label="Название турнира"><input value={title} maxLength={80} onChange={event => setTitle(event.target.value)} /></Field>
        {!validation && <Field label="Формат"><select value={options.mode} onChange={event => {
          const mode = event.target.value as TournamentOptions['mode']
          select([])
          set(mode === 'character' ? { ...options, mode, starts: 'varied', openingBook: false } : { ...options, mode })
        }}>
          <option value="match">Матч двух соперников</option><option value="round-robin">Круговой турнир</option>
          <option value="reference">Серия против эталона</option><option value="character">Влияние характера на силу</option></select></Field>}
        <Field label="Начальные позиции"><select value={options.starts} onChange={event => set({ ...options, starts: event.target.value as TournamentOptions['starts'] })}>
          <option value="standard">Начальная позиция</option><option value="varied">{validation ? '50 стартов по группам ECO' : 'Цикл из шести позиций'}</option></select></Field>
      </div>
      {options.mode === 'reference' && <p className="muted small">Первый выбранный соперник будет эталоном.</p>}
      {options.mode === 'character' && <p className="muted small">Один соперник сыграет против своей базовой политики при тех же лимитах. Каждая позиция разыгрывается со сменой цвета.</p>}
      {validation ? <>
        <div className="form-grid">
          <Field label="Эталонная конфигурация"><select value={chosenReference?.id ?? ''} onChange={event => chooseReference(event.target.value)}>
            {references.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></Field>
          <Field label="Проверяемый движок"><select value={config.engine} onChange={event => setConfig({ ...config, engine: event.target.value })}>
            {entries.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
          <Field label="Цель калибровки"><select value={config.target} onChange={event => setConfig({ ...config, target: Number(event.target.value) })}>
            {[400,600,800,1000,1200,1400,1600,1800,2000,2200,2400,2600,2800,3000].map(level => <option key={level} value={level}>{level} Elo · цель</option>)}</select></Field>
          <Field label="Проверяемый характер"><select value={config.character} onChange={event => setConfig({ ...config, character: event.target.value })}>
            <option value="">Базовая политика</option>{Object.keys(personalities).map(name => <option key={name}>{name}</option>)}</select></Field>
        </div>
        {applied && <small>{applied.applied} · {applied.note}</small>}
        <button className="secondary" disabled={!candidate || drafts.length === 7 ||
          drafts.some(item => item.engine === config.engine && item.target === config.target && item.character === config.character)}
          onClick={() => setDrafts([...drafts, config])}>Добавить конфигурацию в серию</button>
        {drafts.map((item, index) => <div className="record-line" key={index}>
          <span>{entries.find(row => row.id === item.engine)?.name ?? item.engine} · {item.target} · {item.character || 'базовая политика'}</span>
          <button className="text-button" onClick={() => setDrafts(drafts.filter((_, at) => at !== index))}>Убрать</button>
        </div>)}
        <p className="muted small">Запланировано {(drafts.length || 1) * options.repeats * 2} партий. Сравнение проводится с одним выбранным эталоном. Длительность зависит от бюджета и позиции.</p>
      </> : <div className="opponent-picker">{rows.map(row => <label key={row.id}><input type="checkbox" checked={ids.includes(row.id)}
        disabled={!ids.includes(row.id) && (ids.length >= capacity || options.mode === 'character' && row.config.max)}
        onChange={event => select(event.target.checked ? [...ids, row.id] : ids.filter(id => id !== row.id))} />{row.name}</label>)}</div>}
      <div className="form-grid">{rangeFields.map(([key,label,min,max]) => <NumberField key={key} label={label} min={min} max={max} value={options[key]}
        onChange={value => set({ ...options, [key]: value })} />)}</div>
      {!validation && <Toggle label="Учитывать книги соперников" value={options.openingBook} onChange={openingBook => set({ ...options, openingBook })} />}
      <button className="primary" onClick={create} disabled={!canStart}>Создать очередь</button>
      {problem && <p className="error">{problem}</p>}
    </section>
    <section className="panel stack">
      <h2>Результаты</h2>
      {!tournament ? <Empty>Создайте турнир и запустите очередь вручную.</Empty> : <>
        <Field label="История турниров"><select value={tournament.id} onChange={event => { choose(event.target.value); selectRound('') }}>
          {tournaments.map(row => <option key={row.id} value={row.id}>{row.title} · {statuses[row.status]}</option>)}</select></Field>
        <div className="row wrap">
          <button className="primary" disabled={tournament.status === 'running' || tournament.status === 'done' || store.tournaments.some(row => row.status === 'running')}
            onClick={() => void runTournament(tournament.id)}>{tournament.status === 'queued' ? 'Запустить турнир' : 'Продолжить турнир'}</button>
          <button className="secondary" disabled={tournament.status !== 'running'} onClick={() => stopTournament(tournament.id, 'paused')}>Пауза турнира</button>
          <button className="secondary" disabled={tournament.status === 'done'} onClick={() => stopTournament(tournament.id, 'stopped')}>Остановить турнир</button>
          <button className="text-button" disabled={!tournament.rounds.some(row => row.game?.plies.length)}
            onClick={() => exportFile('chess-lab-tournament.pgn', tournamentPgn(tournament))}>Экспорт PGN</button>
        </div>
        <p className="muted small" role="status">{statuses[tournament.status]} · {tournament.rounds.filter(row => row.game?.outcome).length}/{tournament.rounds.length} · внутренняя выборка</p>
        {counts && <small>По правилам {counts.natural} · предел ходов {counts.limit} · технические сбои {counts.failure} ·
          {' '}незавершённые {counts.unfinished} · ожидают {counts.pending} · зафиксировано сбоев и повторов {counts.retries}</small>}
        {tournament.strengthProfiles?.length ? <details><summary>Сохранённые профили силы</summary>
          <div className="detail-body stack small">{tournament.strengthProfiles.map(profile => <div className="record-line" key={profile.participant}>
            <span>{tournament.options.participants.find(row => row.id === profile.participant)?.name}</span>
            <small>{strengthProfileText(profile)}</small></div>)}</div>
        </details> : null}
        <table className="opponent-table"><caption>Естественные результаты</caption><thead><tr><th>Соперник</th><th>В</th><th>Н</th><th>П</th><th>Очки</th></tr></thead><tbody>
          {tournamentTable(tournament).map(row => <tr key={row.profile.id}><td>{row.profile.name}</td><td>{row.wins}</td><td>{row.draws}</td><td>{row.losses}</td><td>{row.points}</td></tr>)}
        </tbody></table>
        {!validation && tournamentTable(tournament).map(row => <small className="muted" key={row.profile.id}>{row.profile.name} · {row.pairs} полных пар, {row.positions} стартов
          {row.scorePercent == null ? '' : ' · очки ' + row.scorePercent + '%'}
          {' · для оценки относительно эталона откройте калибровку силы'}</small>)}
        {validation && <>
          <small className="muted">Точка отсчёта 0 · {tournament.options.participants[0].name}. Среднее по стартовым позициям, обе стороны, 95% интервал Хёффдинга при независимости стартов.</small>
          {measures.map(({ name, result }) => <div className="record-line" key={result.participant}>
            <span>{name}</span><small>{result.paired} полных пар · {result.starts} стартов
              {result.interval && result.proportion != null ? ' · ' + (result.proportion * 100).toFixed(0) + '% очков · 95% ДИ ' +
                (result.interval[0] * 100).toFixed(0) + '–' + (result.interval[1] * 100).toFixed(0) + '%' : ''}
              {result.index == null ? ' · индекс пока не определён' : ' · индекс CHESS LAB ' + result.index}
              {' · предел ' + result.counts.limit + ' · сбои ' + result.counts.failure}</small>
          </div>)}
          <button className="text-button" onClick={() => exportFile('chess-lab-strength.json',
            JSON.stringify({ profiles: tournament.strengthProfiles, measures, counts }, null, 2), 'application/json')}>Экспорт измерений JSON</button>
        </>}
        <Field label="Партия для просмотра"><select value={picked?.id ?? ''} onChange={event => selectRound(event.target.value)}>
          {tournament.rounds.map((row, index) => <option key={row.id} value={row.id}>{index + 1} · {row.game?.title ??
            tournament.options.participants.find(profile => profile.id === row.white)?.name + ' — ' + tournament.options.participants.find(profile => profile.id === row.black)?.name}
            {row.game?.outcome ? ' · ' + row.game.outcome.reason : ''}</option>)}</select></Field>
        <div className="opponent-mini-board"><Board fen={board?.fen() ?? picked?.fen ?? START} last={picked?.game?.plies.at(-1)?.uci} /></div>
        {picked?.error && <p className="error">{picked.error}</p>}
        {picked?.game && <button className="text-button" onClick={() => store.addAnalysis({ fen: picked.fen,
          moves: picked.game!.plies.map(ply => ply.uci) }, picked.game?.title)}>Открыть позицию партии в анализе</button>}
      </>}
    </section>
  </div>
}

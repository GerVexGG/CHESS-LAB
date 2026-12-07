import { useMemo, useState } from 'react'
import { Activity, Dices, FlaskConical, GitCompare, Plus, Star } from 'lucide-react'
import { Chess, type Color } from 'chess.js'
import { calibrationSummary, practiceFen } from '../core/opponent-lab'
import { engineSearch } from '../core/engine'
import { START, validatePosition } from '../core/chess'
import { profiles } from '../core/game'
import { availableOpponentEngine, chooseOpponent, importOpponent, internalTarget, launchOpponent, libraryOpponents, makeOpponent,
  oddsFen, opponentCategories, prepareOpponent } from '../core/opponents'
import { practicePositions } from '../core/opponent-study'
import { getEngineEntries, useLab } from '../core/store'
import type { OpponentCategory, OpponentProfile, TrainingGame } from '../core/opponent-types'
import { Board, Dialog, Empty, Field, NumberField, PageHeader, Toggle, useFile } from '../ui/common'
import { OpponentEditor, RepertoireEditor, styleLabels } from './OpponentEditor'
import { CalibrationPanel, PlayerSamples, SampleDetails, TournamentPanel } from './OpponentStudies'
import { PersonalityMatrix } from './PersonalityMatrix'

const panes = [['all','Все соперники'], ['editor','Конструктор'], ['imitation','Имитации игроков'], ['calibrate','Калибровка силы'],
  ['measure','Замеры позиций'], ['matrix','Матрица характеров'],
  ['tournament','Турниры'], ['books','Репертуары']] as const

export function OpponentLab() {
  const state = useLab()
  const entries = getEngineEntries(state)
  const stored = state.opponents
  const [edited, edit] = useState<OpponentProfile>()
  const [duel, chooseDuel] = useState<OpponentProfile>()
  const [practice, setPractice] = useState(false)
  const [compared, setCompared] = useState<[OpponentProfile, OpponentProfile]>()
  const [left, setLeft] = useState('')
  const [right, setRight] = useState('')
  const [category, setCategory] = useState('')
  const [query, search] = useState('')
  const [favorites, setFavorites] = useState(false)
  const [concealed, hide] = useState(false)
  const [random, setRandom] = useState('profile')
  const [from, setFrom] = useState(1100)
  const [to, setTo] = useState(1900)
  const [unit, setUnit] = useState('шкала настроек Stockfish')
  const [problem, setProblem] = useState('')
  const pane = state.opponentPane ?? 'all'
  const show = (opponentPane: string) => useLab.setState({ opponentPane })
  const rows = [...stored, ...libraryOpponents(entries).filter(row => !stored.some(saved => saved.id === row.id))]
  const available = rows.filter(row => entries.some(entry => entry.id === row.config.engine && availableOpponentEngine(entry)))
  const visible = rows.filter(row => (!category || row.category === category) && (!favorites || row.favorite) &&
    (row.name + ' ' + row.config.profile + ' ' + entries.find(entry => entry.id === row.config.engine)?.name).toLowerCase().includes(query.trim().toLowerCase()))
  const latest = edited ?? rows[0]
  const calibrations = [...available, ...entries.filter(availableOpponentEngine).map(entry => makeOpponent(entry.name, 'custom',
    { engine: entry.id, max: true }, 'calibration-' + entry.id))]
  const save = (value: OpponentProfile) => { state.put('opponents', value); edit(value); state.notify('Соперник сохранён') }
  const importer = useFile('.json,application/json', text => {
    try { const row = importOpponent(text, entries); edit(row); show('editor'); setProblem('') }
    catch (error) { setProblem(String(error)) }
  })
  function randomOpponent() {
    setProblem('')
    const eligible = available.filter(row => (!category || row.category === category) && (!favorites || row.favorite))
    const base = chooseOpponent(eligible, entries, { favorite: random === 'favorite', bounds: random === 'range' ? [from, to] : undefined, unit })
    if (!base) { setProblem('Нет соперников с подтверждённой настройкой по этим условиям.'); return }
    if (random === 'engine') {
      const engines = entries.filter(availableOpponentEngine).filter(entry => eligible.some(row => row.config.engine === entry.id) || !category && !favorites)
      const engine = engines[Math.floor(Math.random() * engines.length)]
      if (engine) chooseDuel(makeOpponent(engine.name, 'custom', { engine: engine.id, max: true }))
    } else if (random === 'style') {
      const keys = Object.keys(profiles).filter(key => key !== 'Максимальная сила')
      const style = keys[Math.floor(Math.random() * keys.length)]
      chooseDuel({ ...base, config: { ...base.config, profile: style, style: { ...profiles[style].style }, max: false, diversity: 45 } })
    } else if (random === 'book') {
      const modes = ['surprise','aggressive','positional','gambits','anti']
      const pick = () => modes[Math.floor(Math.random() * modes.length)]
      chooseDuel({ ...base, config: { ...base.config, max: false }, policy: { ...base.policy, repertoire: {
        w: { ...base.policy.repertoire.w, mode: pick() }, b: { ...base.policy.repertoire.b, mode: pick() },
      } } })
    } else chooseDuel(base)
  }
  return <><PageHeader title="Лаборатория соперников" subtitle="Профили игры, имитации по партиям и сравнение движков">
    <button className="secondary" onClick={() => setPractice(true)}><FlaskConical size={17} /> Практика</button>
    <button className="secondary" onClick={importer}>Импорт JSON</button>
    <button className="primary" onClick={() => { edit(makeOpponent()); show('editor') }}><Plus size={17} /> Новый соперник</button>
  </PageHeader>
    <div className="segmented opponent-tabs" role="tablist" aria-label="Лаборатория соперников">{panes.map(([id,label]) =>
      <button key={id} role="tab" aria-selected={pane === id} className={pane === id ? 'selected' : ''} onClick={() => show(id)}>{label}</button>)}</div>
    {problem && <p className="error" role="alert">{problem}</p>}
    {pane === 'all' && <div className="stack">
      <section className="panel stack opponent-filters">
        <div className="form-grid">
          <Field label="Поиск соперника"><input value={query} onChange={event => search(event.target.value)} /></Field>
          <Field label="Категория"><select value={category} onChange={event => setCategory(event.target.value)}><option value="">Все категории</option>
            {Object.entries(opponentCategories).map(([id,label]) => <option value={id} key={id}>{label}</option>)}</select></Field>
          <Toggle label="Избранные" value={favorites} onChange={setFavorites} />
          <Toggle label="Скрыть соперника до конца партии" value={concealed} onChange={hide} />
        </div>
        <div className="row wrap">
          <Field label="Случайный выбор"><select value={random} onChange={event => setRandom(event.target.value)}>
            <option value="profile">Соперник по категории</option><option value="engine">Движок</option><option value="style">Характер</option>
            <option value="book">Репертуар</option><option value="favorite">Избранный соперник</option><option value="range">В диапазоне настройки силы</option>
          </select></Field>
          {random === 'range' && <>
            <Field label="Шкала"><select value={unit} onChange={event => setUnit(event.target.value)}>
              {['шкала настроек Stockfish','уровни модели Maia','вход SelfElo Maia-3','UCI Elo'].map(item => <option key={item}>{item}</option>)}
            </select></Field>
            <NumberField label="От" value={from} min={0} max={5000} onChange={setFrom} />
            <NumberField label="До" value={to} min={0} max={5000} onChange={setTo} />
          </>}
          <button className="secondary" onClick={randomOpponent}><Dices size={15} /> Случайный соперник</button>
        </div>
        <div className="row wrap">
          <Field label="Сравнить слева"><ProfileSelect rows={rows} value={left} onChange={setLeft} /></Field>
          <Field label="Сравнить справа"><ProfileSelect rows={rows} value={right} onChange={setRight} /></Field>
          <button className="secondary" disabled={!left || !right || left === right} onClick={() => setCompared([rows.find(row => row.id === left)!, rows.find(row => row.id === right)!])}>
            <GitCompare size={15} /> Сравнить профили</button>
        </div>
      </section>
      <div className="opponent-cards">{visible.map(row => {
        const entry = entries.find(entry => entry.id === row.config.engine)
        const settings = internalTarget(row, entries)
        return <article className="panel stack lab-opponent-card" key={row.id}>
          <div className="row between"><span className="tag">{opponentCategories[row.category]}</span>
            <button className="text-button" aria-label={row.favorite ? 'Убрать из избранного ' + row.name : 'В избранное ' + row.name}
              onClick={() => state.put('opponents', { ...row, favorite: !row.favorite })}><Star size={16} fill={row.favorite ? 'currentColor' : 'none'} /></button></div>
          <h2>{row.name}</h2>
          <small className="muted">{entry?.name ?? row.config.engine} · {row.config.max ? 'Прямой поиск' : row.config.profile}</small>
          <small>{settings ? settings.value + ' · ' + settings.unit : 'Сила не калибрована'}{row.sample ? ' · ' + row.sample.games + ' партий PGN' : ''}</small>
          <div className="row wrap"><button className="primary" disabled={!entry || !availableOpponentEngine(entry)} onClick={() => chooseDuel(row)}>Играть</button>
            <button className="text-button" onClick={() => { edit(row); show('editor') }}>Настроить</button></div>
        </article>
      })}</div>
      {!visible.length && <Empty>По выбранным фильтрам соперников нет.</Empty>}
    </div>}
    {pane === 'editor' && (latest ? <OpponentEditor key={latest.id} value={latest} save={save}
      saved={stored.some(row => row.id === latest.id)} launch={chooseDuel} /> : <Empty>Создайте соперника, чтобы настроить движок и характер.</Empty>)}
    {pane === 'imitation' && <PlayerSamples save={row => { save(row); show('editor') }} />}
    {pane === 'calibrate' && <TournamentPanel validation rows={available} />}
    {pane === 'measure' && <CalibrationPanel rows={calibrations} />}
    {pane === 'matrix' && <PersonalityMatrix entries={entries} />}
    {pane === 'tournament' && <TournamentPanel rows={available} />}
    {pane === 'books' && <section className="panel stack">
      <Field label="Соперник для редактирования"><ProfileSelect rows={rows} value={latest?.id ?? ''} onChange={id => edit(rows.find(row => row.id === id))} /></Field>
      {latest && <BookPanel key={latest.id} value={latest} save={save} />}
    </section>}
    {duel && <PracticeLaunch profile={duel} rows={available} concealed={concealed} close={() => chooseDuel(undefined)} />}
    {practice && <PracticeLaunch rows={available} concealed={false} close={() => setPractice(false)} initial="odds" />}
    {compared && <Dialog title="Сравнение соперников" close={() => setCompared(undefined)}><div className="modal-body opponent-columns">
      {compared.map(row => <Comparison key={row.id} row={row} />)}</div></Dialog>}
  </>
}

function ProfileSelect({ rows, value, onChange }: { rows: OpponentProfile[]; value: string; onChange: (id: string) => void }) {
  return <select value={value} onChange={event => onChange(event.target.value)}><option value="">Выберите соперника</option>
    {rows.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select>
}

function Comparison({ row }: { row: OpponentProfile }) {
  const data = useLab(state => state.calibrations.find(calibration => calibration.id === row.id))
  const results = calibrationSummary(data)
  return <section className="stack"><h2>{row.name}</h2><small>{row.config.engine} · {row.config.profile}
    {row.config.max ? ' · прямой ответ' : ' · ' + row.config.elo + ' (настройка)'}</small>
    {Object.entries(styleLabels).map(([key,label]) => <div className="opponent-meter" key={key}><span>{label}</span>
      <meter min={0} max={100} value={row.config.style[key as keyof typeof row.config.style]} /><small>{row.config.style[key as keyof typeof row.config.style]}</small></div>)}
    <p className="muted small">Калибровка · {results.n} замеров · потеря {results.averageLoss ?? '—'} сп. · ответ {results.wall ?? '—'} мс</p>
    {row.sample && <SampleDetails sample={row.sample} />}
  </section>
}

function BookPanel({ value, save }: { value: OpponentProfile; save: (value: OpponentProfile) => void }) {
  const [rules, setRules] = useState(value.policy.repertoire)
  return <><RepertoireEditor profile={{ ...value, policy: { ...value.policy, repertoire: rules } }} update={setRules} />
    <button className="primary" onClick={() => save({ ...value, policy: { ...value.policy, repertoire: rules }, updated: Date.now() })}>Сохранить книги</button></>
}

function PracticeLaunch({ profile, rows, concealed, close, initial = 'normal' }: {
  profile?: OpponentProfile; rows: OpponentProfile[]; concealed: boolean; close: () => void; initial?: 'normal' | 'odds'
}) {
  const state = useLab()
  const [id, choose] = useState(profile?.id ?? rows.find(row => row.category === 'human')?.id ?? '')
  const selected = id === profile?.id ? profile : rows.find(row => row.id === id)
  const [kind, setKind] = useState<'normal' | TrainingGame['kind']>(initial)
  const [side, setSide] = useState<Color>('w')
  const [beneficiary, setBeneficiary] = useState<Color>('w')
  const [minutes, setMinutes] = useState(state.settings[0].game.minutes)
  const [bonus, setBonus] = useState(3)
  const [odds, setOdds] = useState<'p' | 'pp' | 'n' | 'b' | 'r' | 'clock' | 'limit' | 'fen'>('p')
  const [fen, setFen] = useState('')
  const [snapshot, setSnapshot] = useState('')
  const [source, setSource] = useState('example')
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const history = useMemo(() => kind === 'swindle' || kind === 'convert' ? practicePositions(state.games.filter(game =>
    source === 'archive' ? game.imported : !game.imported), side, kind) : [], [kind, state.games, source, side])
  const prepared = selected && prepareOpponent(selected, { ...state.settings[0].game, player: side, minutes },
    { games: state.games, reviews: state.reviews, entries: getEngineEntries(state) }, concealed)
  const sampleFen = () => {
    const fields = practiceFen.split(' ')
    const advantaged = kind === 'convert' ? side : side === 'w' ? 'b' : 'w'
    if (advantaged === 'b') fields[0] = fields[0].split('').map(char => /[A-Za-z]/.test(char) ?
      char === char.toUpperCase() ? char.toLowerCase() : char.toUpperCase() : char).join('')
    fields[1] = side
    return fields.join(' ')
  }
  const boardFen = kind === 'odds' && ['p','pp','n','b','r'].includes(odds) ? oddsFen(beneficiary, odds as 'p') :
    kind === 'odds' && odds === 'fen' ? fen : kind === 'swindle' || kind === 'convert' ? source === 'example' ? sampleFen() : snapshot : START
  let preview = START
  try { if (boardFen) preview = new Chess(boardFen).fen() } catch { /* Keep the last valid preview. */ }
  async function start() {
    if (!prepared) return
    setProblem(''); setBusy(true)
    try {
      let config = prepared
      let training: TrainingGame | undefined
      const initialFen = boardFen
      if (kind === 'odds') {
        training = { kind, source: odds }
        if (odds === 'clock' && !minutes) throw Error('Для форы по времени нужны часы.')
        if (odds === 'limit') {
          if (beneficiary !== side) throw Error('Лимит движка даёт фору игроку. Выберите свой цвет получателем.')
          config = { ...config, think: Math.min(config.think, 125), depth: Math.min(config.depth, 5), threads: 1, hash: 16, nodeLimit: 2000 }
        }
      } else if (kind === 'swindle' || kind === 'convert') {
        if (!initialFen) throw Error('Выберите разобранную позицию.')
        const board = validatePosition(initialFen)
        const result = await engineSearch('human-analysis', { fen: board.fen(), depth: 15, multiPv: 1, timeMs: 300, threads: 1, hash: 32 })
        const line = result.lines[0]
        const cp = line?.centipawns ?? (line?.mate != null ? Math.sign(line.mate) * 1000 : 0)
        const advantage = cp * (board.turn() === side ? 1 : -1)
        if (!line || (kind === 'swindle' ? advantage > -130 : advantage < 130)) throw Error('Stockfish не подтвердил нужное преимущество в этой позиции.')
        training = { kind, source, startCp: advantage, bestCp: advantage, bestAt: 0, samples: [{ ply: 0, cp: advantage }] }
        config = { ...config, max: false, opponent: { ...config.opponent!, human: true } }
      }
      const game = launchOpponent({ config, mode: 'versus', fen: initialFen || START, training,
        clockBonus: kind === 'odds' && odds === 'clock' ? { color: beneficiary, minutes: bonus } : undefined })
      state.runGame(game); close()
    } catch (error) { setProblem(String(error)) } finally { setBusy(false) }
  }
  return <Dialog title={concealed ? 'Скрытый соперник' : profile?.name ?? 'Практическая партия'} close={close}>
    <div className="modal-body opponent-columns">
      <section className="stack">
        {!concealed && <Field label="Соперник"><ProfileSelect rows={profile && !rows.some(row => row.id === profile.id) ? [profile, ...rows] : rows} value={id} onChange={choose} /></Field>}
        <Field label="Режим партии"><select value={kind} onChange={event => { setKind(event.target.value as typeof kind); setSnapshot('') }}>
          <option value="normal">Обычная</option><option value="odds">С форой</option><option value="swindle">Спасти худшую позицию</option>
          <option value="convert">Реализовать преимущество</option></select></Field>
        <div className="form-grid">
          <Field label="Ваш цвет"><select value={side} onChange={event => { setSide(event.target.value as Color); setSnapshot('') }}>
            <option value="w">Белые</option><option value="b">Чёрные</option></select></Field>
          <NumberField label="Минут на сторону" min={0} max={180} value={minutes} onChange={setMinutes} />
        </div>
        {kind === 'odds' && <>
          <Field label="Фора"><select value={odds} onChange={event => setOdds(event.target.value as typeof odds)}>
            <option value="p">Одна пешка</option><option value="pp">Две пешки</option><option value="n">Конь</option><option value="b">Слон</option>
            <option value="r">Ладья</option><option value="clock">Дополнительное время</option><option value="limit">Ограничение движка</option>
            <option value="fen">Своя позиция FEN</option></select></Field>
          <Field label="Кто получает фору"><select value={beneficiary} onChange={event => setBeneficiary(event.target.value as Color)}>
            <option value="w">Белые</option><option value="b">Чёрные</option></select></Field>
          {odds === 'clock' && <NumberField label="Дополнительные минуты" min={1} max={60} value={bonus} onChange={setBonus} />}
          {odds === 'fen' && <Field label="Начальная FEN"><input value={fen} onChange={event => setFen(event.target.value)} /></Field>}
        </>}
        {(kind === 'swindle' || kind === 'convert') && <>
          <Field label="Источник позиции"><select value={source} onChange={event => { setSource(event.target.value); setSnapshot('') }}>
            <option value="example">Учебный эндшпиль</option><option value="history">Мои разобранные партии</option>
            <option value="archive">Разобранный импорт PGN</option></select></Field>
          {source !== 'example' && <Field label="Разобранная позиция"><select value={snapshot} onChange={event => setSnapshot(event.target.value)}>
            <option value="">Выберите позицию</option>{history.map(row => <option key={row.fen + row.label} value={row.fen}>{row.label}</option>)}</select></Field>}
        </>}
        {!concealed && prepared?.opponent.adjustment && <p className="game-state small">{prepared.opponent.adjustment}</p>}
        <button className="primary" disabled={busy || !selected} onClick={() => void start()}>{busy ? 'Проверяем позицию…' : 'Начать партию с профилем'}</button>
        {problem && <p className="error" role="alert">{problem}</p>}
      </section>
      <section className="stack"><div className="opponent-mini-board"><Board fen={preview} flip={side === 'b'} /></div>
        {kind !== 'normal' && <small className="muted">Тренировочная партия учитывается отдельно.</small>}</section>
    </div>
  </Dialog>
}

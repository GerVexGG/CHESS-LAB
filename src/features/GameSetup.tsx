import { useEffect, useMemo, useState } from 'react'
import type { Color } from 'chess.js'
import { Play, Shuffle } from 'lucide-react'
import { replay, sideName, START } from '../core/chess'
import { defaultConfig, newGame, pause, profiles } from '../core/game'
import { interruptGame } from '../core/game-runtime'
import { getOpeningBook, repertoireModes } from '../core/opening-book'
import { openingName } from '../core/study'
import { getEngine, getEngineEntries, useLab } from '../core/store'
import type { Game, GameConfig, PlayMode, Style } from '../core/types'
import { Dialog, Field, NumberField, Piece, Toggle, useCorpus } from '../ui/common'
import { sound } from '../ui/sound'
import { engineCategory } from './EngineResources'

export const engineName = (id: string) => getEngine(id)?.name ?? (id === 'stockfish' ? 'Stockfish 19' : id === 'maia' ? 'Maia Chess' : id)
const presetList: [string, Partial<GameConfig>, PlayMode][] = [
  ['Обычная партия', { diversity: 0 }, 'versus'],
  ['Человеческий соперник', { engine: 'maia', profile: 'Человекоподобный' }, 'versus'],
  ['Агрессивный соперник', { profile: 'Агрессор', repertoire: 'aggressive', diversity: 45 }, 'versus'],
  ['Непредсказуемая партия', { profile: 'Хаос', repertoire: 'anti', policy: 'random', diversity: 80 }, 'versus'],
  ['Тренировка дебюта', { repertoire: 'family' }, 'versus'],
  ['Максимальная сила', { profile: 'Максимальная сила', max: true, policy: 'strong' }, 'versus'],
  ['ИИ против ИИ', { blackEngine: 'maia', max: true }, 'engines'],
  ['Свободный эксперимент', {}, 'manual'],
]
const styleLabels: Record<keyof Style, string> = { aggression: 'Агрессивность', exchange: 'Размены', sacrifice: 'Жертвы',
  openness: 'Открытость позиции', risk: 'Риск', mistakes: 'Склонность к неточностям', speed: 'Скорость решения' }

export function GameSetup({ close, initialFen, editing, branch, initialPanel = 'engine' }: {
  close: () => void; initialFen?: string; editing?: Game; branch?: Game; initialPanel?: string
}) {
  const store = useLab()
  const openings = useCorpus('openings').data
  const entries = getEngineEntries(store)
  const seed = editing ?? branch
  const [config, set] = useState(seed?.config ?? store.settings[0].game)
  const [mode, setMode] = useState<PlayMode>(seed?.mode ?? 'versus')
  const [color, setColor] = useState<Color | 'random'>(config.player)
  const [fen, setFen] = useState(initialFen === START ? '' : initialFen ?? '')
  const [panel, setPanel] = useState(initialPanel)
  const [query, find] = useState('')
  const [category, setCategory] = useState('')
  const [preset, namePreset] = useState('')
  const [error, fail] = useState('')
  const patch = <K extends keyof GameConfig>(key: K, value: GameConfig[K]) => set(current => ({ ...current, [key]: value }))
  const available = (id: string) => entries.some(e => e.id === id && !e.disabled && (e.exe || id === 'stockfish' || id === 'maia') &&
    (!e.managed || !e.diagnostic?.error && (e.qualified || e.diagnostic?.moves?.length)))
  const candidates = entries.filter(row => !category || row.category === category || category === 'Lightweight' && row.category === 'Classic'
    || category === 'favorite' && row.favorite)
  const options = [...entries].filter(row => candidates.includes(row) || [config.engine, config.blackEngine].includes(row.id))
    .sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite))).map(row =>
      <option key={row.id} value={row.id} disabled={!available(row.id)}>{row.name}{row.favorite ? ' ★' : ''}{available(row.id) ? '' : ' · недоступен'}</option>)
  const entry = entries.find(row => row.id === config.engine)
  const capabilities = entry?.diagnostic?.identity?.options
  const humanModel = entry?.adapter === 'maia' || entry?.adapter === 'maia3'
  const needsBook = ['family', 'line'].includes(config.repertoire)
  const selected = openings.find(row => row.id === config.openingId)
  const bookRows = useMemo(() => {
    const term = query.trim().toLowerCase()
    return openings.filter(o => !term || [o.name, openingName(o), o.eco].some(x => x.toLowerCase().includes(term))).slice(0, 40)
  }, [openings, query])
  const ready = mode === 'manual' || available(config.engine) && (mode !== 'engines' || available(config.blackEngine ?? config.engine)) && (!needsBook || !!selected)
  useEffect(() => {
    if (panel === 'book') void getOpeningBook([]).catch(() => undefined)
  }, [panel])
  const choose = (next: GameConfig, mode: PlayMode) => { set(next); setColor(next.player); setMode(mode) }
  function commit() {
    if (!ready) return
    try {
      const now = Date.now()
      const currentStore = useLab.getState()
      const next = { ...config, player: color === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') as Color : color,
        max: config.max || config.policy === 'strong', diversity: config.diversity ?? 0,
        engineName: engineName(config.engine), blackEngineName: engineName(config.blackEngine ?? config.engine),
        nativeOptions: config.nativeOptions ?? { ...getEngine(config.engine)?.options },
        blackNativeOptions: config.blackNativeOptions ?? { ...getEngine(config.blackEngine ?? config.engine)?.options } }
      if (editing) {
        const current = currentStore.games.find(row => row.id === editing.id)
        if (!current || current.outcome) throw Error('Партия уже завершена.')
        interruptGame(current.id)
        currentStore.updateGame({ ...pause(current, now), config: { ...next, minutes: current.config.minutes, increment: current.config.increment },
          paused: current.paused, anchor: current.anchor == null ? null : now, mode, manualTurn: false, bookState: undefined, unrated: true })
      } else if (branch) {
        currentStore.runGame({ ...branch, config: { ...next, minutes: branch.config.minutes, increment: branch.config.increment },
          mode, manualTurn: false, bookState: undefined })
      } else {
        const opening = needsBook && next.startWithOpening && selected
        const game = newGame(next, opening ? replay(START, opening.moves).fen() : fen.trim() || START, now)
        if (game.outcome) throw Error('В этой позиции партия уже окончена.')
        currentStore.patchSettings({ game: next })
        currentStore.runGame({ ...game, mode, unrated: mode !== 'versus' || Boolean(opening) || undefined, paused: false, anchor: now })
        sound('start')
      }
      close()
    } catch (error) { fail(String(error)) }
  }
  return <Dialog title={branch ? 'Соперник для ветки' : editing ? 'Настройки соперника' : 'Новая партия'} close={close}>
    <div className="workspace-tabs setup-tabs" role="tablist" aria-label="Настройка партии">
      {[['engine','Движок'],['book','Дебют'],['time','Время'],['advanced','Расчёт'],['presets','Пресеты']].map(([id, label]) =>
        <button key={id} role="tab" aria-selected={panel === id} onClick={() => setPanel(id)}>{label}</button>)}
    </div>
    <div className="modal-body setup-body stack">
      {panel === 'engine' && <>
        <Field label="Управление сторонами"><select value={mode} onChange={e => setMode(e.target.value as PlayMode)}>
          <option value="versus">Вы против движка</option><option value="manual">За обе стороны вручную</option><option value="engines">Движок против движка</option>
        </select></Field>
        {mode !== 'manual' && <>
          <div className="row wrap">
            <Field label="Категория соперника"><select value={category} onChange={e => setCategory(e.target.value)}>
              <option value="">Все категории</option><option value="favorite">Избранные</option>
              {[...new Set(['Lightweight', ...entries.flatMap(row => row.category ? [row.category] : [])])].map(key =>
                <option key={key} value={key}>{engineCategory(key)}</option>)}
            </select></Field>
            <button className="secondary" disabled={!candidates.some(row => available(row.id))} onClick={() => {
              const eligible = candidates.filter(row => available(row.id))
              const next = eligible[Math.floor(Math.random() * eligible.length)]
              if (next) set({ ...config, engine: next.id, nativeOptions: undefined, blackNativeOptions: config.blackEngine ? config.blackNativeOptions : undefined })
            }}><Shuffle size={15} /> Случайный соперник</button>
          </div>
          <div className="form-grid">
            <Field label={mode === 'engines' ? 'Движок за белых' : 'Шахматный движок'}><select value={config.engine} onChange={e =>
              set({ ...config, engine: e.target.value, nativeOptions: undefined, blackNativeOptions: config.blackEngine ? config.blackNativeOptions : undefined })}>{options}</select></Field>
            {mode === 'engines' && <Field label="Движок за чёрных"><select value={config.blackEngine ?? config.engine} onChange={e =>
              set({ ...config, blackEngine: e.target.value, blackNativeOptions: undefined })}>{options}</select></Field>}
            <Field label="Игровой характер"><select value={config.profile} onChange={e => {
              const profile = e.target.value
              set({ ...config, profile, style: profiles[profile].style, max: profile === 'Максимальная сила',
                policy: profile === 'Максимальная сила' ? 'strong' : 'balanced', diversity: config.diversity ?? 40 })
            }}>{Object.keys(profiles).map(name => <option key={name}>{name}</option>)}</select></Field>
          </div>
          {!humanModel && config.engine !== 'stockfish' && !capabilities?.some(o => /^(UCI_Elo|Skill Level)$/i.test(o.name)) ?
            <p className="muted small">Сила не калибрована. Доступны время и глубина поиска.</p> :
            <NumberField label={config.engine === 'maia' ? 'Модель Maia · 1100–1900' : 'Целевая сила Elo'} value={config.elo}
              min={config.engine === 'maia' ? 1100 : 800} max={config.engine === 'maia' ? 1900 : 3500} step={config.engine === 'maia' ? 200 : 50}
              onChange={v => set({ ...config, elo: v, max: false, policy: config.policy === 'strong' ? 'balanced' : config.policy })} />}
          <Toggle label="Максимальная сила" value={config.max} onChange={value => set({ ...config, max: value, policy: value ? 'strong' : 'balanced' })} />
          {humanModel && <p className="small muted">Maia выбирает ходы по локальной модели. Дебютная книга применяется отдельно.</p>}
          {entry?.adapter === 'maia3' && <Toggle label="Проверять кандидатов Maia-3 в Stockfish" value={config.humanGuard ?? false} onChange={v => patch('humanGuard', v)} />}
        </>}
        <div className="color-picker">{(['w','b','random'] as const).map(id => <button key={id} aria-pressed={color === id} onClick={() => setColor(id)}>
          {id === 'random' ? <Shuffle size={18} /> : <Piece code={id + 'K'} />}{id === 'random' ? 'Случайный цвет' : sideName(id)}</button>)}</div>
      </>}
      {panel === 'book' && <>
        <Field label="Дебютный репертуар"><select value={config.repertoire} onChange={e => patch('repertoire', e.target.value)}>
          {repertoireModes.map(([id, title]) => <option key={id} value={id}>{title}</option>)}
          {[['italian','Итальянская партия'],['queen','Ферзевый гамбит'],['sicilian','Сицилианская защита']].map(([id, title]) => <option key={id} value={id}>{title}</option>)}
        </select></Field>
        {needsBook && <>
          <Field label="Поиск дебюта"><input value={query} onChange={e => find(e.target.value)} placeholder="Название или ECO" /></Field>
          <Field label="Вариант"><select value={config.openingId ?? ''} onChange={e => patch('openingId', e.target.value)}>
            <option value="">Выберите вариант</option>{[...(selected && !bookRows.includes(selected) ? [selected] : []), ...bookRows].map(row =>
              <option key={row.id} value={row.id}>{row.eco} · {openingName(row)}</option>)}</select></Field>
          {!seed && <Toggle label="Начать с позиции выбранного варианта" value={config.startWithOpening ?? false} onChange={v => patch('startWithOpening', v)} />}
        </>}
        <NumberField label="Максимальная потеря по Stockfish, сп. (0 отключает проверку)" value={config.bookGuard ?? 0} min={0} max={300} onChange={v => patch('bookGuard', v)} />
        {!seed && <Field label="Исходный FEN"><input value={fen} onChange={e => setFen(e.target.value)} placeholder="Начальная позиция" /></Field>}
      </>}
      {panel === 'time' && <>
        {seed ? <p className="muted">Сохраняются контроль времени и текущие часы.</p> : <>
          <div className="segmented">{[[0,0,'Без времени'],[3,2,'3 + 2'],[10,5,'10 + 5'],[15,10,'15 + 10']].map(([m, i, label]) =>
            <button className={config.minutes === m && config.increment === i ? 'selected' : ''} key={label}
              onClick={() => set({ ...config, minutes: Number(m), increment: Number(i) })}>{label}</button>)}</div>
          <div className="form-grid"><NumberField label="Минуты на сторону" value={config.minutes} min={0} max={180} onChange={v => patch('minutes', v)} />
            <NumberField label="Добавление, сек." value={config.increment} min={0} max={120} onChange={v => patch('increment', v)} /></div>
        </>}
        <Field label="Политика времени"><select value={config.timePolicy ?? 'fixed'} onChange={e => patch('timePolicy', e.target.value as GameConfig['timePolicy'])}>
          <option value="fixed">Фиксированный предел на ход</option><option value="clock">Учитывать остаток времени</option></select></Field>
      </>}
      {panel === 'advanced' && <>
        <div className="form-grid">
          <NumberField label="Глубина" value={config.depth} min={1} max={35} onChange={v => patch('depth', v)} />
          <NumberField label="Обдумывание, мс" value={config.think} min={40} max={30000} onChange={v => patch('think', v)} />
          <NumberField label="Потоки" value={config.threads} min={1} max={32} onChange={v => patch('threads', v)} />
          <NumberField label="Память Hash, МБ" value={config.hash} min={16} max={4096} onChange={v => patch('hash', v)} />
        </div>
        <Field label="Политика выбора"><select value={config.policy ?? 'balanced'} onChange={e => {
          const policy = e.target.value as GameConfig['policy']; set({ ...config, policy, max: policy === 'strong' })
        }}>{[['strong','Максимальная сила'],['balanced','Сбалансированное разнообразие'],['random','Непредсказуемая игра'],
          ['rare','Редкие продолжения'],['anti','Антиповтор'],['risk','Рискованная игра']].map(([id,label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
        <Field label={'Разнообразие · ' + (config.diversity ?? 0) + '%'}><input type="range" min={0} max={100} value={config.diversity ?? 0} onChange={e => patch('diversity', Number(e.target.value))} /></Field>
        <NumberField label="Предел потери оценки, сп." value={config.maxLoss ?? 110} min={0} max={220} onChange={v => patch('maxLoss', v)} />
        {(config.nativeOptions || config.blackNativeOptions) && <button className="text-button" onClick={() =>
          set({ ...config, nativeOptions: undefined, blackNativeOptions: undefined })}>Взять актуальные параметры UCI из библиотеки</button>}
        {!humanModel && <details><summary>Предпочтения хода</summary><div className="stack detail-body">{Object.entries(styleLabels).map(([key, label]) => {
          const name = key as keyof Style
          return <Field key={key} label={label + ' · ' + config.style[name]}><input type="range" min={0} max={100} value={config.style[name]}
            onChange={e => patch('style', { ...config.style, [name]: Number(e.target.value) })} /></Field>
        })}</div></details>}
      </>}
      {panel === 'presets' && <>
        <div className="opponent-presets">{presetList.map(([label, values, mode]) => <button className="secondary" key={label} onClick={() => {
          const profile = values.profile ?? defaultConfig.profile
          choose({ ...defaultConfig, ...profiles[profile], profile, ...values }, mode)
          setPanel(values.repertoire === 'family' ? 'book' : 'engine')
        }}>{label}</button>)}</div>
        {store.opponentPresets.map(row => <div className="row between" key={row.id}>
          <button className="secondary" onClick={() => { choose(row.config, row.mode); setPanel('engine') }}>{row.name}</button>
          <button className="text-button danger" onClick={() => store.remove('opponentPresets', row.id)}>Удалить</button>
        </div>)}
        <Field label="Название пресета"><input value={preset} maxLength={80} onChange={e => namePreset(e.target.value)} /></Field>
        <button className="secondary" disabled={!preset.trim()} onClick={() => {
          const values = { ...config, nativeOptions: config.nativeOptions ?? { ...getEngine(config.engine)?.options },
            blackNativeOptions: config.blackNativeOptions ?? { ...getEngine(config.blackEngine ?? config.engine)?.options } }
          store.put('opponentPresets', { id: crypto.randomUUID(), name: preset.trim(), config: values, mode }); namePreset('')
        }}>Сохранить пресет</button>
      </>}
    </div>
    <footer className="setup-footer">
      <div><strong>{mode === 'manual' ? 'Ручная партия' : engineName(config.engine)}</strong><small>{config.minutes ? config.minutes + ' + ' + config.increment : 'Без времени'}</small></div>
      {!ready && <p className="error small">{needsBook && !selected ? 'Выберите дебют.' : 'Подключите движок в библиотеке.'}</p>}
      {error && <p className="error small" role="alert">{error}</p>}
      <button className="primary" disabled={!ready} onClick={commit}><Play size={16} /> {branch ? 'Создать ветку' : editing ? 'Применить' : 'Начать партию'}</button>
    </footer>
  </Dialog>
}

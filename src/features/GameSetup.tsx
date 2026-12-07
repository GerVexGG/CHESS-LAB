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
import { prepareOpponent } from '../core/opponents'
import { eloBandLabel, eloBands, targetEloBand, targetEloMax, targetEloMin, targetStrength, ultimateConfig, ultimateLimits, ultimatePresets } from '../core/difficulty'
import { personality } from '../core/personalities'
import { personalitySupport, supportLabels } from '../core/personality-support'
import { PersonalityPicker } from './PersonalityPicker'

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
const styleLabels: Record<Exclude<keyof Style,'speed'>, string> = { aggression: 'Агрессивность', exchange: 'Размены', sacrifice: 'Жертвы',
  openness: 'Открытость позиции', risk: 'Риск', mistakes: 'Склонность к неточностям' }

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
  const [selection, setSelection] = useState<'auto' | 'manual' | 'random'>('manual')
  const [chosen, chooseEngine] = useState<string>()
  const [beforeUltimate, rememberOrdinary] = useState<GameConfig>()
  const [typedElo, typeElo] = useState<string>()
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
  const selectedPersonality = personality(config.profile, config.personality)
  const target = config.targetElo ?? Math.max(targetEloMin, Math.min(targetEloMax, config.elo))
  const verified = entries.filter(row => available(row.id) && (row.qualified || row.diagnostic?.moves?.length) &&
    !row.diagnostic?.error && !row.diagnostic?.invalidated)
  const preferredEngine = (selectedPersonality?.weights.human ?? 0) >= 55 ? 'maia3' : 'stockfish'
  const ranked = verified.map(row => ({ row, strength: targetStrength(row, target, config.max) })).sort((a,b) =>
    Number(b.strength.strict) - Number(a.strength.strict) ||
    Number(b.row.id === preferredEngine) - Number(a.row.id === preferredEngine) ||
    Number(b.row.id === 'stockfish') - Number(a.row.id === 'stockfish'))
  const strict = ranked.some(item => item.strength.strict)
  const recommended = (strict ? ranked.filter(item => item.strength.strict).slice(0, 6) : ranked.slice(0, 4)).map(item => item.row)
  const chosenEngine = recommended.find(row => row.id === chosen) ?? recommended[0]
  const manualEngine = mode === 'engines' || selection === 'manual'
  function selectTarget(elo: number, maximum = false) {
    set(current => ({ ...current, elo, targetElo: elo, difficulty: undefined, max: maximum,
      policy: maximum ? 'strong' : current.policy === 'strong' ? 'balanced' : current.policy }))
  }
  function chooseRival(ultimate: boolean) {
    if (Boolean(config.ultimate) === ultimate) return
    if (ultimate) {
      rememberOrdinary(config)
      set(ultimateConfig(config, 'balanced'))
    } else set({ ...(beforeUltimate ?? defaultConfig), minutes: config.minutes, increment: config.increment, player: config.player })
  }
  function strengthCard(row: typeof entries[number], interactive = false) {
    const settings = targetStrength(row, target, config.max, config)
    const calibration = store.calibrations.find(record => record.id === 'calibration-' + row.id &&
      record.engineVersion === (row.version ?? row.name) && record.samples.length)
    const support = personalitySupport(row, config.profile, config.personality, available('stockfish'))
    return <article className="panel stack strength-card" key={row.id}>
      <strong>{row.name}</strong>
      <small>Цель · {config.max ? 'Максимальная сила' : target + ' Elo'}</small>
      <small>Установлено · {settings.applied}</small>
      <small>Диапазон · {settings.range}</small>
      <small>Метод · {settings.method}</small>
      <small>Характер · {config.max ? 'Отключён' : supportLabels[support.status] + ' · ' + support.detail}</small>
      <small className="muted">{settings.note}</small>
      <small>Калибровка · {calibration ? calibration.samples.length + ' позиционных замеров' : 'позиционных замеров нет'}</small>
      {interactive && <button className="secondary" type="button" aria-pressed={chosenEngine?.id === row.id}
        onClick={() => chooseEngine(row.id)}>{chosenEngine?.id === row.id ? 'Выбран' : 'Выбрать ' + row.name}</button>}
    </article>
  }
  const humanModel = entry?.adapter === 'maia' || entry?.adapter === 'maia3'
  const needsBook = !config.ultimate && ['family', 'line'].includes(config.repertoire)
  const selected = openings.find(row => row.id === config.openingId)
  const bookRows = useMemo(() => {
    const term = query.trim().toLowerCase()
    return openings.filter(o => !term || [o.name, openingName(o), o.eco].some(x => x.toLowerCase().includes(term))).slice(0, 40)
  }, [openings, query])
  const ready = mode === 'manual' ||
    (manualEngine || config.ultimate ? available(config.engine) : recommended.length > 0) &&
    (mode !== 'engines' || available(config.blackEngine ?? config.engine)) && (!needsBook || !!selected)
  useEffect(() => {
    if (panel === 'book') void getOpeningBook([]).catch(() => undefined)
  }, [panel])
  const choose = (next: GameConfig, mode: PlayMode) => { set(next); setColor(next.player); setMode(mode) }
  function commit() {
    if (!ready) return
    try {
      const now = Date.now()
      const currentStore = useLab.getState()
      const picked = mode === 'versus' && !manualEngine && !config.ultimate && recommended.length ?
        selection === 'auto' ? chosenEngine : recommended[Math.floor(Math.random() * recommended.length)] : undefined
      const input = picked ? { ...config, engine: picked.id, opponent: undefined, nativeOptions: undefined } : config
      const preset = input.ultimate ? ultimateConfig(input, input.ultimate) : input
      const actual = targetStrength(getEngine(preset.engine), target, preset.max)
      const next = { ...preset, ...(preset.ultimate ? {} : { targetElo: target, difficulty: undefined, elo: actual.elo ?? target }),
        player: color === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') as Color : color,
        max: preset.max || preset.policy === 'strong', diversity: preset.diversity ?? 0,
        engineName: engineName(preset.engine), blackEngineName: engineName(config.blackEngine ?? preset.engine),
        nativeOptions: preset.nativeOptions ?? { ...getEngine(preset.engine)?.options },
        blackNativeOptions: config.blackNativeOptions ?? { ...getEngine(config.blackEngine ?? config.engine)?.options } }
      if (editing) {
        const current = currentStore.games.find(row => row.id === editing.id)
        if (!current || current.outcome) throw Error('Партия уже завершена.')
        interruptGame(current.id)
        currentStore.updateGame({ ...pause(current, now), config: { ...next, minutes: current.config.minutes, increment: current.config.increment },
          paused: current.paused, anchor: current.anchor == null ? null : now, mode, manualTurn: false, manualBoth: false,
          technicalFailure: undefined, bookState: undefined, unrated: true })
      } else if (branch) {
        currentStore.runGame({ ...branch, config: { ...next, minutes: branch.config.minutes, increment: branch.config.increment },
          mode, manualTurn: false, manualBoth: false, bookState: undefined })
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
        <Field label="Управление сторонами"><select value={mode} onChange={e => {
          const next = e.target.value as PlayMode
          if (next !== 'versus') chooseRival(false)
          setMode(next)
        }}>
          <option value="versus">Вы против движка</option><option value="manual">За обе стороны вручную</option><option value="engines">Движок против движка</option>
        </select></Field>
        {mode !== 'manual' && <>
          {mode === 'versus' && <div className="segmented" role="group" aria-label="Режим соперника">
            <button className={!config.ultimate ? 'selected' : ''} aria-pressed={!config.ultimate} onClick={() => chooseRival(false)}>Обычный соперник</button>
            <button className={config.ultimate ? 'selected' : ''} aria-pressed={Boolean(config.ultimate)} onClick={() => chooseRival(true)}>Stockfish Ultimate · Победитель</button>
          </div>}
          {config.ultimate && <Field label="Пресет Ultimate"><select value={config.ultimate} onChange={event => set(ultimateConfig(config, event.target.value as keyof typeof ultimatePresets))}>
            {Object.entries(ultimatePresets).map(([id, row]) => <option key={id} value={id}>{row.name}</option>)}</select></Field>}
          {config.ultimate && <div className="game-state small"><strong>{ultimatePresets[config.ultimate].name}</strong>
            <small>Полная сила Stockfish 19. Ослабление, характеры и адаптация отключены.</small>
            <small>{ultimateLimits(config.ultimate, store.settings[0].limits, config.minutes)}</small>
            {config.ultimate === 'unlimited' && !config.minutes && <small>Для завершения поиска нажмите «Ход сейчас».</small>}</div>}
          {!config.ultimate && <>
          <div className="form-grid">
            {mode === 'versus' && <Field label="Подбор соперника"><select value={selection} onChange={event => setSelection(event.target.value as typeof selection)}>
              <option value="auto">Автоматический</option><option value="manual">Ручной</option><option value="random">Случайный по сложности</option>
            </select></Field>}
            <Field label="Сложность"><select value={config.max ? 'max' : targetEloBand(target)} onChange={event => {
              if (event.target.value === 'max') selectTarget(target, true)
              else selectTarget(eloBands[Number(event.target.value)].default)
            }}>{eloBands.map((band, index) => <option key={band.name} value={index}>{eloBandLabel(band)}</option>)}
              <option value="max">Максимальная сила · без ослабления</option></select></Field>
          </div>
          {!config.max && <div className="form-grid">
            <Field label="Целевой Elo"><input type="number" min={targetEloMin} max={targetEloMax} value={typedElo ?? target}
              onChange={event => {
                typeElo(event.target.value)
                const value = event.target.valueAsNumber
                if (Number.isInteger(value) && value >= targetEloMin && value <= targetEloMax) selectTarget(value)
              }}
              onBlur={event => {
                const value = event.target.valueAsNumber
                if (Number.isFinite(value)) selectTarget(Math.round(Math.max(targetEloMin, Math.min(targetEloMax, value))))
                typeElo(undefined)
              }}
              onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} /></Field>
            <Field label="Ползунок Elo · шаг 50"><input type="range" min={targetEloMin} max={targetEloMax} step={50}
              value={target} onChange={event => selectTarget(Number(event.target.value))} /></Field>
          </div>}
          <small className="muted">Целевой Elo — ориентир сложности. Уровни движка и модели указаны на их собственных шкалах.</small>
          <PersonalityPicker name={config.profile} weights={config.personality} engine={manualEngine ? entry : chosenEngine} helper={available('stockfish')} onChange={(profile, personality) =>
            set({ ...config, profile, personality, style: profiles[profile]?.style ?? config.style })} />
          {!manualEngine && <>
            {!strict && <p className="muted small">Подтверждённого соответствия цели нет. Следующие конфигурации приблизительны.</p>}
            <div className="strength-cards">{recommended.map(row => strengthCard(row, selection === 'auto'))}</div>
          </>}
          </>}
          {!config.ultimate && manualEngine && <>
          {mode === 'versus' && store.opponents.length > 0 && <Field label="Готовый соперник"><select value={config.opponent?.id ?? ''}
            onChange={event => {
              const profile = store.opponents.find(row => row.id === event.target.value)
              if (profile) {
                const copied = prepareOpponent(profile, config, { games: store.games, reviews: store.reviews, entries }, config.opponent?.concealed)
                set(seed ? { ...copied, elo: profile.config.elo, opponent: { ...copied.opponent, adjustment: undefined } } : copied)
              } else set({ ...config, opponent: undefined })
            }}><option value="">Отдельные параметры</option>
            {store.opponents.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></Field>}
          {config.opponent?.adjustment && !seed && <p className="muted small">{config.opponent.adjustment}</p>}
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
          </div>
          {entry && strengthCard(entry)}
          {mode === 'engines' && config.blackEngine && config.blackEngine !== config.engine &&
            entries.filter(row => row.id === config.blackEngine).map(row => strengthCard(row))}
          {humanModel && <p className="small muted">Maia выбирает ходы по локальной модели. Дебютная книга применяется отдельно.</p>}
          {entry?.adapter === 'maia3' && <Toggle label="Проверять кандидатов Maia-3 в Stockfish" value={config.humanGuard ?? false} onChange={v => patch('humanGuard', v)} />}
          </>}
        </>}
        <div className="color-picker">{(['w','b','random'] as const).map(id => <button key={id} aria-pressed={color === id} onClick={() => setColor(id)}>
          {id === 'random' ? <Shuffle size={18} /> : <Piece code={id + 'K'} />}{id === 'random' ? 'Случайный цвет' : sideName(id)}</button>)}</div>
      </>}
      {panel === 'book' && <>
        {!config.ultimate && <>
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
        </>}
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
        {!config.ultimate && <>
        <Field label="Политика времени"><select value={config.timePolicy ?? 'fixed'} onChange={e => patch('timePolicy', e.target.value as GameConfig['timePolicy'])}>
          <option value="fixed">Фиксированный предел на ход</option><option value="clock">Учитывать остаток времени</option></select></Field>
        <Field label="Темп соперника"><select value={config.pace?.mode ?? 'instant'} onChange={event =>
          patch('pace', { ...config.pace, mode: event.target.value as NonNullable<GameConfig['pace']>['mode'] })}>
          {([['instant','Мгновенный'],['fast','Быстрый'],['human','Человекоподобный'],['measured','Размеренный'],['custom','Пользовательский']] as const)
            .map(([id,label]) => <option value={id} key={id}>{label}</option>)}</select></Field>
        {config.pace?.mode === 'custom' && <div className="form-grid"><NumberField label="Пауза от, мс" value={config.pace.min ?? 0} min={0} max={5000}
          onChange={min => patch('pace', { mode: 'custom', min, max: Math.max(min, config.pace?.max ?? 0) })} />
          <NumberField label="Пауза до, мс" value={config.pace.max ?? 0} min={config.pace.min ?? 0} max={5000}
            onChange={max => patch('pace', { mode: 'custom', min: config.pace?.min ?? 0, max })} /></div>}
        </>}
        <Toggle label="Пауза часов при техническом сбое в тренировке" value={config.freezeOnFailure !== false} onChange={value => patch('freezeOnFailure', value)} />
      </>}
      {panel === 'advanced' && <>
        {config.max && <p className="game-state small">Движок получает максимальный поддерживаемый навык. Elo-ограничение, характер, книга, ослабление и разнообразие отключены. Лимиты поиска остаются.</p>}
        {config.ultimate ? <p className="muted small">{config.threads} потоков · Hash {config.hash} МиБ · {config.ultimate === 'unlimited' ?
          'до остановки или по часам партии' : 'до ' + config.think + ' мс на ход, глубина до ' + config.depth}</p> : <>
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
        {(!humanModel || config.opponent?.human) && <details><summary>Предпочтения хода</summary><div className="stack detail-body">{Object.entries(styleLabels).map(([key, label]) => {
          const name = key as keyof Style
          return <Field key={key} label={label + ' · ' + config.style[name]}><input type="range" min={0} max={100} value={config.style[name]}
            onChange={e => patch('style', { ...config.style, [name]: Number(e.target.value) })} /></Field>
        })}</div></details>}
        </>}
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
      <div><strong>{mode === 'manual' ? 'Ручная партия' : config.ultimate ? 'Победитель · Stockfish 19' :
        manualEngine ? engineName(config.engine) : selection === 'auto' ? chosenEngine?.name : 'Случайный проверенный движок'}</strong>
        <small>{config.minutes ? config.minutes + ' + ' + config.increment : 'Без времени'}</small></div>
      {!ready && <p className="error small">{needsBook && !selected ? 'Выберите дебют.' : 'Подключите движок в библиотеке.'}</p>}
      {error && <p className="error small" role="alert">{error}</p>}
      <button className="primary" disabled={!ready} onClick={commit}><Play size={16} /> {branch ? 'Создать ветку' : editing ? 'Применить' : 'Начать партию'}</button>
    </footer>
  </Dialog>
}

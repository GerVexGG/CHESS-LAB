import { useMemo, useState } from 'react'
import { CopyPlus, Download, Play, Save } from 'lucide-react'
import { profiles } from '../core/game'
import { adaptationLabels, availableOpponentEngine, makeOpponent, opponentCategories, phases, strengthRange } from '../core/opponents'
import { repertoireModes } from '../core/opening-book'
import { exportFile, getEngineEntries, useLab } from '../core/store'
import { openingName } from '../core/study'
import type { OpponentCategory, OpponentProfile, RepertoireRule } from '../core/opponent-types'
import type { GameConfig, Style } from '../core/types'
import { Field, NumberField, Toggle, useCorpus } from '../ui/common'
import { PersonalityPicker } from './PersonalityPicker'

export const styleLabels: Record<Exclude<keyof Style,'speed'>, string> = { aggression: 'Агрессивность', exchange: 'Размены', sacrifice: 'Жертвы',
  openness: 'Открытость позиции', risk: 'Риск', mistakes: 'Склонность к ошибкам' }
export function OpponentEditor({ value, saved, save, launch }: { value: OpponentProfile; saved: boolean;
  save: (row: OpponentProfile) => void; launch: (row: OpponentProfile) => void }) {
  const entries = getEngineEntries(useLab()).filter(availableOpponentEngine)
  const [draft, setDraft] = useState(value)
  const config = draft.config
  const policy = draft.policy
  const selected = entries.find(row => row.id === config.engine)
  const range = strengthRange(selected)
  const enabled = Boolean(draft.name.trim() && selected)
  const change = (patch: Partial<GameConfig>) => setDraft(row => ({ ...row, config: { ...row.config, ...patch } }))
  function prepare() {
    const name = draft.name.trim()
    return { ...draft, updated: Date.now(), name, policy: { ...policy, name } }
  }
  return <div className="opponent-columns">
    <section className="panel stack">
      <h2>Конструктор</h2>
      <div className="form-grid">
        <Field label="Название соперника"><input value={draft.name} maxLength={80} onChange={event => setDraft({ ...draft, name: event.target.value })} /></Field>
        <Field label="Категория"><select value={draft.category} onChange={event => setDraft({ ...draft, category: event.target.value as OpponentCategory })}>
          {Object.entries(opponentCategories).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
        <Field label="Основной движок"><select value={config.engine} onChange={event => change({ engine: event.target.value, nativeOptions: undefined })}>
          {entries.map(entry => <option key={entry.id} value={entry.id}>{entry.name}{entry.version ? ' · ' + entry.version : ''}</option>)}</select></Field>
        <Field label="Вспомогательный движок"><select value={policy.auxiliary === config.engine ? '' : policy.auxiliary}
          onChange={event => setDraft({ ...draft, policy: { ...policy, auxiliary: event.target.value } })}>
          <option value="">Без отдельного движка</option>{entries.filter(entry => entry.id !== config.engine).map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select></Field>
        <Field label="Игровой характер"><select value={config.profile} onChange={event => {
          const profile = event.target.value
          const max = profile === 'Максимальная сила'
          change({ profile, style: { ...profiles[profile].style }, max, policy: max ? 'strong' : config.policy === 'strong' ? 'balanced' : config.policy })
        }}>{Object.keys(profiles).map(name => <option key={name}>{name}</option>)}</select></Field>
        <Field label="Политика времени"><select value={config.timePolicy ?? 'fixed'} onChange={event => change({ timePolicy: event.target.value as GameConfig['timePolicy'] })}>
          <option value="fixed">Лимит на ход</option><option value="clock">Доля оставшегося времени</option></select></Field>
        {(range || selected?.id === 'stockfish' || policy.human) && <NumberField label={range?.unit ?? 'Целевая настройка силы'} value={config.elo} min={range?.min ?? 800}
          max={range?.max ?? 3500} step={selected?.adapter === 'maia' ? 200 : 50} onChange={elo => change({ elo })} />}
        <NumberField label="Лимит хода, мс" min={40} max={30000} value={config.think} onChange={think => change({ think })} />
        <NumberField label="Глубина" min={1} max={35} value={config.depth} onChange={depth => change({ depth })} />
        <NumberField label="Потоки" min={1} max={32} value={config.threads} onChange={threads => change({ threads })} />
        <NumberField label="Hash, МиБ" min={16} max={4096} value={config.hash} onChange={hash => change({ hash })} />
        <NumberField label="Допустимая потеря, сп." min={0} max={450} value={config.maxLoss ?? 150} onChange={maxLoss => change({ maxLoss })} />
      </div>
      <div className="form-grid">
        <Toggle label="Человекоподобный выбор с Maia" value={policy.human} onChange={human => setDraft({ ...draft, policy: { ...policy, human } })} />
        <Toggle label="Максимальная сила" value={config.max} onChange={max => change({ max, policy: max ? 'strong' : 'balanced' })} />
        <Field label="Подстройка между партиями"><select value={policy.adapt} onChange={event => setDraft({ ...draft, policy: {
          ...policy, adapt: event.target.value as typeof policy.adapt } })}>
          {Object.entries(adaptationLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
        {policy.adapt === 'skill' && <Field label="Фаза для тренировки"><select value={policy.focus} onChange={event =>
          setDraft({ ...draft, policy: { ...policy, focus: event.target.value as typeof policy.focus } })}>
          {Object.entries(phases).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>}
      </div>
      <div className="row wrap">
        <button className="primary" disabled={!enabled} onClick={() => save(prepare())}><Save size={15} /> Сохранить соперника</button>
        <button className="secondary" disabled={!enabled} onClick={() => launch(prepare())}><Play size={15} /> Тестовая партия</button>
        {saved && <button className="secondary" onClick={() => {
          const row = prepare(), id = crypto.randomUUID(), name = row.name + ' · копия'
          save({ ...row, id, name, policy: { ...row.policy, id, name } })
        }}><CopyPlus size={15} /> Дублировать</button>}
        <button className="text-button" disabled={!enabled} onClick={() => exportFile('chess-lab-opponent.json', JSON.stringify(prepare(), null, 2), 'application/json')}>
          <Download size={15} /> Экспорт JSON</button>
      </div>
    </section>
    <section className="panel stack">
      <h2>{draft.name || 'Соперник'}</h2>
      <PersonalityPicker name={config.profile} weights={config.personality} onChange={(profile, personality) =>
        change({ profile, personality, style: profiles[profile]?.style ?? config.style })} />
      <p className="muted small">{selected?.name ?? 'Движок недоступен'} · {config.profile} · {config.max ? 'Прямой ответ движка' :
        policy.human ? 'Политика Maia и проверка оценки' : 'Профиль отбора вариантов'}</p>
      {policy.human && selected && <small className="muted">Модель · {selected.adapter === 'maia' ? 'Maia, ближайший уровень 1100–1900' :
        selected.adapter === 'maia3' ? 'Maia-3 5M' : 'Maia как вспомогательный прогноз'}</small>}
      {config.max && <p className="muted small">В максимальной силе характер и книги выключены.</p>}
      {Object.entries(styleLabels).map(([key, label]) => <Field key={key} label={label + ' · ' + config.style[key as keyof Style]}>
        <input type="range" min={0} max={100} value={config.style[key as keyof Style]} onChange={event =>
          change({ style: { ...config.style, [key]: Number(event.target.value) } })} /></Field>)}
      <Field label={'Разнообразие · ' + (config.diversity ?? 0)}><input type="range" min={0} max={100} value={config.diversity ?? 0}
        onChange={event => change({ diversity: Number(event.target.value) })} /></Field>
      <RepertoireEditor profile={draft} update={repertoire => setDraft({ ...draft, policy: { ...policy, repertoire } })} />
    </section>
  </div>
}

export function RepertoireEditor({ profile, update }: { profile: OpponentProfile; update: (value: OpponentProfile['policy']['repertoire']) => void }) {
  const [color, setColor] = useState<'w' | 'b'>('w')
  const [query, find] = useState('')
  const corpus = useCorpus('openings').data
  const own = useLab(state => state.customOpenings)
  const rule = profile.policy.repertoire[color]
  const openings = useMemo(() => [...own, ...corpus], [own, corpus])
  const candidate = openings.filter(row => rule.weights[row.id] != null || query.trim() &&
    (openingName(row) + ' ' + row.name + ' ' + row.eco).toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => Number(rule.weights[b.id] != null) - Number(rule.weights[a.id] != null)).slice(0, 15)
  const change = (patch: Partial<RepertoireRule>) => update({ ...profile.policy.repertoire, [color]: { ...rule, ...patch } })
  return <div className="stack opponent-repertoire">
    <div className="segmented">{(['w','b'] as const).map(side => <button type="button" key={side} className={color === side ? 'selected' : ''}
      onClick={() => { setColor(side); find('') }}>{side === 'w' ? 'Книга белых' : 'Книга чёрных'}</button>)}</div>
    <Field label="Источник книги"><select value={rule.mode} onChange={event => change({ mode: event.target.value })}>
      {repertoireModes.filter(([id]) => !['family','line'].includes(id) && (id !== 'archive' || profile.policy.book)).map(([id, label]) =>
        <option key={id} value={id}>{label}</option>)}</select></Field>
    {rule.mode !== 'archive' && <details><summary>Дополнительные репертуары · {rule.additional?.length ?? 0}</summary>
      <div className="opponent-picker detail-body">{repertoireModes.filter(([id]) =>
        !['any','archive','surprise','family','line'].includes(id) && id !== rule.mode).map(([id, label]) =>
        <label key={id}><input type="checkbox" checked={rule.additional?.includes(id) ?? false} onChange={event =>
          change({ additional: event.target.checked ? [...rule.additional ?? [], id] : rule.additional?.filter(item => item !== id) })} />{label}</label>)}</div>
    </details>}
    <NumberField label="Глубина книги, полуходов" min={0} max={60} value={rule.depth} onChange={depth => change({ depth })} />
    <Toggle label="Антиповтор по истории соперника" value={rule.antiRepeat} onChange={antiRepeat => change({ antiRepeat })} />
    {rule.mode !== 'archive' && (rule.mode !== 'any' || Boolean(rule.additional?.length)) && <>
      <Field label="Найти линию для веса или запрета"><input value={query} onChange={event => find(event.target.value)} /></Field>
      {candidate.map(row => <div className="record-line" key={row.id}>
        <span>{row.eco} · {openingName(row)}</span>
        <NumberField label="Вес (0 — запрет)" min={0} max={20} value={rule.weights[row.id] ?? 1}
          onChange={weight => change({ weights: { ...rule.weights, [row.id]: weight } })} />
        {rule.weights[row.id] != null && <button className="text-button" aria-label={'Сбросить вес ' + openingName(row)} onClick={() => {
          const weights = { ...rule.weights }; delete weights[row.id]; change({ weights })
        }}>Сбросить</button>}
      </div>)}
    </>}
  </div>
}

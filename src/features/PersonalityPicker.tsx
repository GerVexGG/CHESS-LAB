import { useState } from 'react'
import { personalities, personality, personalityAxes, type PersonalityWeights } from '../core/personalities'
import { useLab } from '../core/store'
import { Dialog, Field } from '../ui/common'
import type { EngineEntry } from '../core/types'
import { personalitySupport, supportLabels } from '../core/personality-support'

export function PersonalityPicker({ name, weights, onChange, engine, helper }: { name: string; weights?: PersonalityWeights; engine?: EngineEntry; helper?: boolean;
  onChange: (name: string, weights?: PersonalityWeights) => void }) {
  const saved = useLab(state => state.personalities)
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [query, search] = useState('')
  const [title, setTitle] = useState('')
  const [draft, setDraft] = useState<PersonalityWeights>({})
  const [id, setId] = useState<string>()
  function edit(copy = false) {
    const row = saved.find(row => row.name === name)
    setId(copy ? undefined : row?.id)
    setTitle(copy ? name + ' · копия' : row?.name ?? 'Мой характер')
    setDraft({ ...personality(name, weights)?.weights })
    setEditing(true)
  }
  const definition = personality(name, weights)
  return <div className="stack">
    <div className="row wrap">
      <button type="button" className="secondary" onClick={() => setOpen(true)}>Выбрать характер · {name}</button>
      <button type="button" className="text-button" onClick={() => edit()}>Конструктор характера</button>
    </div>
    {definition && <small className="muted">{definition.criteria}</small>}
    {open && <Dialog title="Характер соперника" close={() => setOpen(false)}><div className="modal-body stack">
      <Field label="Найти характер"><input value={query} onChange={event => search(event.target.value)} /></Field>
      <div className="opponent-cards">{[...Object.entries(personalities).map(([title, value]) => ({ title, definition: value.criteria, weights: undefined })),
        ...saved.map(row => ({ title: row.name, definition: 'Пользовательский характер', weights: row.weights }))].filter(row =>
        row.title.toLowerCase().includes(query.trim().toLowerCase())).map(row =>
        <button type="button" className="panel stack lab-opponent-card" key={row.title} aria-pressed={name === row.title}
          onClick={() => { onChange(row.title, row.weights); setOpen(false) }}><strong>{row.title}</strong><small>{row.definition}</small>
          {engine && <small className="muted">{supportLabels[personalitySupport(engine, row.title, row.weights, helper).status]}</small>}</button>)}</div>
    </div></Dialog>}
    {editing && <Dialog title="Конструктор характера" close={() => setEditing(false)}><div className="modal-body stack">
      <Field label="Название характера"><input value={title} maxLength={60} onChange={event => setTitle(event.target.value)} /></Field>
      <Field label="Смешать поровну с характером"><select value="" onChange={event => {
        const source = personalities[event.target.value]?.weights ?? saved.find(row => row.id === event.target.value)?.weights
        if (source) setDraft(Object.fromEntries(Object.keys(personalityAxes).map(axis => {
          const key = axis as keyof PersonalityWeights
          return [key, Math.round(((draft[key] ?? 0) + (source[key] ?? 0)) / 2)]
        })))
      }}><option value="">Выберите второй характер</option>{Object.keys(personalities).map(key => <option key={key}>{key}</option>)}
        {saved.map(row => <option value={row.id} key={row.id}>{row.name}</option>)}</select></Field>
      <div className="form-grid">{Object.entries(personalityAxes).map(([axis,label]) => {
        const key = axis as keyof PersonalityWeights
        return <Field key={axis} label={label + ' · ' + (draft[key] ?? 0)}><input type="range" min={-100} max={100} value={draft[key] ?? 0}
          onChange={event => setDraft({ ...draft, [axis]: Number(event.target.value) })} /></Field>
      })}</div>
      <div className="row wrap"><button type="button" className="primary" disabled={!title.trim() || title.trim() in personalities ||
        saved.some(row => row.id !== id && row.name === title.trim())} onClick={() => {
        const row = { id: id ?? crypto.randomUUID(), name: title.trim(), weights: draft }
        useLab.getState().put('personalities', row)
        onChange(row.name, row.weights); setEditing(false)
      }}>Сохранить характер</button>
        {id && <button type="button" className="secondary" onClick={() => { setId(undefined); setTitle(title + ' · копия') }}>Дублировать</button>}</div>
    </div></Dialog>}
  </div>
}

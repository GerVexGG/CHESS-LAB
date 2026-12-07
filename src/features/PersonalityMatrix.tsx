import { useState } from 'react'
import type { EngineEntry } from '../core/types'
import { personalities } from '../core/personalities'
import { personalitySupport, supportLabels } from '../core/personality-support'
import { Field } from '../ui/common'

export function PersonalityMatrix({ entries }: { entries: EngineEntry[] }) {
  const [id, choose] = useState('stockfish')
  const [character, chooseCharacter] = useState('Агрессор')
  const current = entries.find(entry => entry.id === id)
  const helper = entries.some(entry => entry.id === 'stockfish' && !entry.disabled)
  const rows = id ? Object.keys(personalities).map(name => ({ name, check: personalitySupport(current, name, undefined, helper) })) :
    entries.map(entry => ({ name: entry.name, check: personalitySupport(entry, character, undefined, helper) }))
  return <section className="panel stack">
    <h2>Совместимость характеров</h2>
    <div className="form-grid">
      <Field label="Движок в матрице"><select value={id} onChange={event => choose(event.target.value)}>
        <option value="">Все движки для одного характера</option>
        {entries.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></Field>
      {!id && <Field label="Характер в матрице"><select value={character} onChange={event => chooseCharacter(event.target.value)}>
        {Object.keys(personalities).map(name => <option key={name}>{name}</option>)}</select></Field>}
    </div>
    <small className="muted">Проверка относится к этим файлам и настройкам движка. При нехватке времени, ходе из книги или полной силе характер может пропускаться.</small>
    <table className="opponent-table"><thead><tr><th>{id ? 'Характер' : 'Движок'}</th><th>Поддержка</th><th>Способ и проверка</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.name}><td>{row.name}</td><td>{supportLabels[row.check.status]}</td><td>{row.check.detail}</td></tr>)}</tbody></table>
  </section>
}

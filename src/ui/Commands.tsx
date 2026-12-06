import { useState } from 'react'
import { ArrowDown, ArrowUp, CornerDownLeft, Search, type LucideIcon } from 'lucide-react'
import { Dialog } from './common'

export type Command = { label: string; run: () => void; icon: LucideIcon; section: string }

export function Commands({ commands, close }: { commands: Command[]; close: () => void }) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const results = commands.filter(item => (item.label + ' ' + item.section).toLowerCase().includes(query.trim().toLowerCase()))
  const active = Math.min(selected, Math.max(0, results.length - 1))
  function run(item: Command) { close(); item.run() }
  return <Dialog title="Командная панель" close={close}><div className="commands" onKeyDown={event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = Math.max(0, Math.min(results.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1)))
      setSelected(next)
      document.getElementById('command-' + next)?.scrollIntoView({ block: 'nearest' })
    }
    if (event.key === 'Enter' && results[active] && !(event.target instanceof HTMLButtonElement)) {
      event.preventDefault(); run(results[active])
    }
  }}>
    <div className="search command-search"><Search size={19} /><input data-initial-focus value={query} onChange={event => { setQuery(event.target.value); setSelected(0) }}
      placeholder="Найти раздел или действие" aria-label="Поиск команд" /></div>
    <div className="command-results">{results.map(({ icon: Icon, ...item }, i) => <button id={'command-' + i} className={i === active ? 'selected' : ''}
      key={item.label} onMouseEnter={() => setSelected(i)} onClick={() => run({ ...item, icon: Icon })}>
      <Icon size={17} /><span>{item.label}</span><small>{item.section}</small></button>)}
      {!results.length && <p className="empty">Команд не найдено</p>}</div>
    <footer><kbd><ArrowUp size={11} /><ArrowDown size={11} /></kbd> Выбрать <kbd><CornerDownLeft size={11} /></kbd> Открыть <kbd>Esc</kbd> Закрыть</footer>
  </div></Dialog>
}

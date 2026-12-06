import { useEffect, useState } from 'react'
import { Activity, Copy, PencilLine, Plus, RotateCcw, Swords, X } from 'lucide-react'
import { useLab } from '../core/store'
import { START } from '../core/chess'
import { Dialog, Field, IconButton } from './common'

export function DeskTabs({ newGame }: { newGame: () => void }) {
  const desk = useLab(state => state.desks[0])
  const games = useLab(state => state.games)
  const route = useLab(state => state.route)
  const [editing, setEditing] = useState<{ id: string; title: string }>()
  const [adding, setAdding] = useState(false)
  const tabs = desk.tabs.filter(tab => tab.kind === 'analysis' || games.some(game => game.id === tab.gameId))
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey || event.metaKey || document.querySelector('[aria-modal=true]')) return
      const state = useLab.getState()
      const desk = state.desks[0]
      const key = event.key.toLowerCase()
      if (key === 't') {
        event.preventDefault()
        if (event.shiftKey) state.reopenTab()
        else setAdding(true)
      } else if (key === 'tab' && desk.tabs.length) {
        event.preventDefault()
        const i = desk.tabs.findIndex(tab => tab.id === desk.selected)
        state.focusTab(desk.tabs[(i + desk.tabs.length + (event.shiftKey ? -1 : 1)) % desk.tabs.length].id)
      } else if (key === 'w' && desk.selected && ['game', 'analysis'].includes(state.route)) {
        event.preventDefault()
        state.removeTab(desk.selected)
      }
    }
    window.addEventListener('keydown', keyboard)
    return () => window.removeEventListener('keydown', keyboard)
  }, [])
  const state = useLab.getState()
  return <>
    <div className="desk-tabs">
      <div className="desk-tab-list" role="tablist" aria-label="Вкладки рабочего пространства">{tabs.map(tab => {
        const Icon = tab.kind === 'game' ? Swords : Activity
        const active = tab.id === desk.selected && tab.kind === route
        return <div className={'desk-tab' + (active ? ' active' : '')} key={tab.id}>
          <button role="tab" aria-selected={active} title={tab.title} onClick={() => state.focusTab(tab.id)}
            onDoubleClick={() => setEditing({ id: tab.id, title: tab.title })}><Icon size={14} /><span>{tab.title}</span></button>
          <IconButton title={'Закрыть вкладку ' + tab.title} action={() => state.removeTab(tab.id)}><X size={13} /></IconButton>
        </div>
      })}</div>
      <div className="row desk-tools">
        <IconButton title="Новая вкладка (Ctrl+T)" action={() => setAdding(true)}><Plus size={16} /></IconButton>
        <IconButton title="Вернуть закрытую вкладку (Ctrl+Shift+T)" disabled={!desk.closed.some(tab =>
          tab.kind === 'analysis' || games.some(game => game.id === tab.gameId))} action={state.reopenTab}><RotateCcw size={14} /></IconButton>
        <IconButton title="Переименовать вкладку" disabled={!tabs.some(tab => tab.id === desk.selected)} action={() => {
          const tab = tabs.find(row => row.id === desk.selected)
          if (tab) setEditing({ id: tab.id, title: tab.title })
        }}><PencilLine size={14} /></IconButton>
        <IconButton title="Дублировать вкладку" disabled={!desk.selected} action={() => {
          if (desk.selected) state.duplicateTab(desk.selected)
        }}><Copy size={14} /></IconButton>
      </div>
    </div>
    {adding && <Dialog title="Новая вкладка" close={() => setAdding(false)}><div className="modal-body stack">
      <button className="primary" onClick={() => { setAdding(false); newGame() }}>Новая партия</button>
      <button className="secondary" onClick={() => { setAdding(false); state.addAnalysis({ fen: START, moves: [] }) }}>Аналитическая доска</button>
      <button className="secondary" onClick={() => { setAdding(false); state.go('import') }}>Импорт PGN / FEN</button>
    </div></Dialog>}
    {editing && <Dialog title="Название вкладки" close={() => setEditing(undefined)}><form className="modal-body stack" onSubmit={event => {
      event.preventDefault(); state.renameTab(editing.id, editing.title); setEditing(undefined)
    }}><Field label="Название"><input data-initial-focus maxLength={80} value={editing.title}
      onChange={event => setEditing({ ...editing, title: event.target.value })} /></Field>
      <button className="primary" disabled={!editing.title.trim()}>Сохранить название</button></form></Dialog>}
  </>
}

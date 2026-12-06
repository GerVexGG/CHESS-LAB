import { useRef } from 'react'
import { Pin, PinOff } from 'lucide-react'
import { useLab } from '../core/store'

export function SplitGrip() {
  const width = useLab(state => state.settings[0].panel)
  const pinned = useLab(state => state.settings[0].pinnedPanels)
  const drag = useRef<{ parent: HTMLElement; start: number; width: number; next: number } | undefined>(undefined)
  const setWidth = (newWidth: number) => useLab.getState().patchSettings({ panel: Math.round(Math.min(485, Math.max(250, newWidth))) })
  return <div className="split-tools">
    <button className="split-pin icon-button" title={pinned ? 'Открепить панель' : 'Закрепить панель'} aria-pressed={pinned}
      onClick={() => useLab.getState().patchSettings({ pinnedPanels: !pinned })}>{pinned ? <Pin size={12} /> : <PinOff size={12} />}</button>
    <div className="split-grip" role="separator" aria-label="Ширина панели" aria-orientation="vertical" tabIndex={0}
      aria-valuenow={width} aria-valuemin={250} aria-valuemax={485} onKeyDown={event => {
        if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
        event.preventDefault(); setWidth(width + (event.key === 'ArrowLeft' ? 12 : -12))
      }} onPointerDown={event => {
        const parent = event.currentTarget.closest<HTMLElement>('.workspace')
        if (!parent || event.button !== 0) return
        drag.current = { parent, start: event.clientX, width, next: width }
        event.currentTarget.setPointerCapture(event.pointerId)
      }} onPointerMove={event => {
        const session = drag.current
        if (!session) return
        const scale = useLab.getState().settings[0].look.scale / 100
        session.next = Math.min(485, Math.max(250, session.width + (session.start - event.clientX) / scale))
        session.parent.style.setProperty('--panel', session.next + 'px')
      }} onLostPointerCapture={() => {
        const session = drag.current
        if (!session) return
        drag.current = undefined
        session.parent.style.removeProperty('--panel')
        setWidth(session.next)
      }} />
  </div>
}

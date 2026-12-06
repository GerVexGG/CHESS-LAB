import { useEffect, useState } from 'react'
import { isTauri, invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { FolderOpen, Monitor, Palette, SlidersHorizontal, UserRound, Volume2 } from 'lucide-react'
import { defaults, useLab } from '../core/store'
import { guideLabels } from './GamePage'
import { Field, NumberField, PageHeader, Toggle, en } from '../ui/common'
import type { Guide, Settings } from '../core/types'

const palettes = [['Лес', '#ced8c4', '#56776b'], ['Графит', '#dbdddc', '#626d76'], ['Орех', '#ead9bd', '#a27050'], ['Глубина', '#cbdce5', '#4d6390']]

export function SettingsPage() {
  const settings = useLab(state => state.settings[0])
  const patch = useLab(state => state.patchSettings)
  const engines = useLab(state => state.engines)
  const [path, setPath] = useState('')
  const t = (ru: string, english: string) => en(settings.language, ru, english)
  useEffect(() => { if (isTauri()) void invoke<string>('local_path').then(setPath).catch(() => undefined) }, [])
  const update = <K extends keyof Settings>(key: K, value: Settings[K]) => patch({ [key]: value })
  return <><PageHeader title={t('Настройки', 'Settings')} subtitle={t('Интерфейс, доска и локальные ресурсы', 'Interface, board and local resources')} />
    <div className="settings-grid">
      <section className="panel stack"><h2><UserRound size={18} /> {t('Профиль', 'Profile')}</h2>
        <Field label={t('Имя', 'Name')}><input value={settings.name} maxLength={35} onChange={e => update('name', e.target.value)} /></Field>
        <Field label={t('Аватар (PNG, JPEG или WebP)', 'Avatar (PNG, JPEG or WebP)')}><input type="file" accept="image/png,image/jpeg,image/webp" onChange={e => {
          const file = e.target.files?.[0]
          if (!file) return
          if (file.size > 850_000) { useLab.getState().notify('Размер файла превышает 850 КБ.', 'error'); return }
          const reader = new FileReader(); reader.onload = () => update('avatar', String(reader.result)); reader.readAsDataURL(file)
        }} /></Field>
        {settings.avatar && <button className="text-button" onClick={() => update('avatar', '')}>{t('Убрать аватар', 'Remove avatar')}</button>}
        <Field label={t('Язык интерфейса', 'Interface language')}><select value={settings.language} onChange={e => update('language', e.target.value as Settings['language'])}>
          <option value="ru">Русский</option><option value="en">English (partial)</option></select></Field></section>
      <section className="panel stack"><h2><Palette size={18} /> {t('Оформление', 'Appearance')}</h2>
        <div className="form-grid"><Field label={t('Тема', 'Theme')}><select value={settings.theme} onChange={e => update('theme', e.target.value as Settings['theme'])}>
          <option value="dark">{t('Тёмная', 'Dark')}</option><option value="graphite">{t('Графитовая', 'Graphite')}</option></select></Field>
          <Field label={t('Акцент', 'Accent')}><input type="color" value={settings.accent} onChange={e => update('accent', e.target.value)} /></Field></div>
        <div className="row wrap">{palettes.map(([title, light, dark]) => <button className="secondary palette" key={title} onClick={() => patch({ light, dark })}>
          <span style={{ background: 'linear-gradient(135deg,' + light + ' 50%,' + dark + ' 50%)' }} />{title}</button>)}</div>
        <div className="form-grid"><Field label={t('Светлые клетки', 'Light squares')}><input type="color" value={settings.light} onChange={e => update('light', e.target.value)} /></Field>
          <Field label={t('Тёмные клетки', 'Dark squares')}><input type="color" value={settings.dark} onChange={e => update('dark', e.target.value)} /></Field></div>
        <Field label={t('Набор фигур', 'Piece set')}><select value={settings.pieces} onChange={e => update('pieces', e.target.value as Settings['pieces'])}>
          <option value="classic">{t('Классический', 'Classic')}</option><option value="symbols">{t('Символы', 'Symbols')}</option></select></Field></section>
      <section className="panel stack"><h2><Monitor size={18} /> {t('Доска и окно', 'Board and window')}</h2>
        <NumberField label={t('Размер доски, %', 'Board size, %')} value={settings.boardScale} min={60} max={125} onChange={v => update('boardScale', v)} />
        <NumberField label={t('Ширина панели, px', 'Panel width, px')} value={settings.panel} min={260} max={440} onChange={v => update('panel', v)} />
        <NumberField label={t('Анимация, мс', 'Animation, ms')} value={settings.animation} min={0} max={700} onChange={v => update('animation', v)} />
        {([['notation', 'Координаты', 'Coordinates'], ['last', 'Последний ход', 'Last move'], ['legal', 'Доступные ходы', 'Legal moves'],
          ['drag', 'Перетаскивание', 'Drag and drop'], ['showPanel', 'Показывать панель игры', 'Show game panel'], ['sidebar', 'Разворачивать навигацию', 'Expand navigation']] as const)
          .map(([key, ru, english]) => <Toggle key={key} label={t(ru, english)} value={settings[key]} onChange={v => update(key, v)} />)}</section>
      <section className="panel stack"><h2><Volume2 size={18} /> {t('Звук и клавиши', 'Sound and keys')}</h2>
        <Toggle label={t('Звуки ходов', 'Move sounds')} value={settings.sounds} onChange={v => update('sounds', v)} />
        <Field label={t('Громкость', 'Volume') + ' · ' + settings.volume + '%'}><input type="range" min={0} max={100} value={settings.volume} onChange={e => update('volume', Number(e.target.value))} /></Field>
        {([['fullscreen', 'Полноэкранный режим', 'Fullscreen'], ['flip', 'Перевернуть доску', 'Flip board'], ['pause', 'Пауза партии', 'Pause game']] as const).map(([id, ru, english]) =>
          <Field label={t(ru, english)} key={id}><input readOnly value={settings.keys[id] === ' ' ? 'Пробел' : settings.keys[id]} onKeyDown={e => {
            if (e.key === 'Tab' || e.ctrlKey || e.metaKey || e.altKey) return
            e.preventDefault(); update('keys', { ...settings.keys, [id]: e.key })
          }} /></Field>)}
        <button className="text-button" onClick={() => update('keys', defaults.keys)}>{t('Восстановить клавиши', 'Reset keys')}</button></section>
      <section className="panel stack"><h2><SlidersHorizontal size={18} /> {t('Помощник', 'Assistant')}</h2>
        {Object.entries(guideLabels).map(([key, label]) => <Toggle key={key} label={label} value={settings.guide[key as keyof Guide]}
          onChange={value => update('guide', { ...settings.guide, [key]: value })} />)}</section>
      <section className="panel stack"><h2><FolderOpen size={18} /> {t('Локальные ресурсы', 'Local resources')}</h2>
        <div className="row wrap"><span className="tag">Stockfish · {engines[0] ? t('доступен', 'available') : '—'}</span>
          <span className="tag">Maia · {engines[1] ? t('доступна', 'available') : '—'}</span></div>
        <Field label={t('Папка таблиц Syzygy', 'Syzygy tables folder')}><input value={settings.syzygy} onChange={e => update('syzygy', e.target.value)} placeholder="D:\Syzygy" /></Field>
        {isTauri() && <button className="secondary" onClick={() => void open({ directory: true, multiple: false }).then(folder => {
          if (typeof folder === 'string') update('syzygy', folder)
        }).catch(error => useLab.getState().notify(String(error), 'error'))}><FolderOpen size={16} /> {t('Выбрать папку', 'Browse')}</button>}
        {path && <div className="subsection stack"><h3>SQLite</h3><code className="small break-word">{path}\chess-lab.sqlite3</code></div>}
      </section>
    </div>
  </>
}

import { useEffect, useState } from 'react'
import { isTauri, invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { FolderOpen, Monitor, Palette, Search, SlidersHorizontal, UserRound, Volume2 } from 'lucide-react'
import { defaults, useLab } from '../core/store'
import { guideLabels } from './GamePage'
import { Field, NumberField, PageHeader, Piece, Toggle, en } from '../ui/common'
import type { Guide, Settings } from '../core/types'
import { boardThemes, pieceSets, soundEvents, themes, type Appearance, type SoundEvent } from '../ui/appearance'
import { sound } from '../ui/sound'

const categories = [
  ['profile', UserRound, 'Профиль', 'Profile', 'имя аватар язык'],
  ['appearance', Palette, 'Оформление', 'Appearance', 'тема цвета accent эффекты прозрачность размытие масштаб анимация свечение ivory emerald custom'],
  ['board', Monitor, 'Доска и фигуры', 'Board and pieces', 'координаты ходы панели меню перетаскивание royal modern classic neo minimal walnut midnight'],
  ['audio', Volume2, 'Звук и клавиши', 'Sound and keys', 'громкость хоткеи полноэкранный f11 пауза звук'],
  ['guide', SlidersHorizontal, 'Помощник', 'Assistant', 'подсказки стрелки оценка лучший ход'],
  ['data', FolderOpen, 'Данные и движки', 'Data and engines', 'sqlite syzygy stockfish maia папка'],
] as const

export function SettingsPage() {
  const settings = useLab(state => state.settings[0])
  const patch = useLab(state => state.patchSettings)
  const engines = useLab(state => state.engines)
  const [path, setPath] = useState('')
  const [category, setCategory] = useState('profile')
  const [query, setQuery] = useState('')
  const t = (ru: string, english: string) => en(settings.language, ru, english)
  useEffect(() => { if (isTauri()) void invoke<string>('local_path').then(setPath).catch(() => undefined) }, [])
  const update = <K extends keyof Settings>(key: K, value: Settings[K]) => patch({ [key]: value })
  const look = settings.look
  const updateLook = <K extends keyof Appearance>(key: K, value: Appearance[K]) => patch({ look: { ...look, [key]: value } })
  const theme = settings.theme === 'dark' ? 'Midnight' : settings.theme === 'graphite' ? 'Obsidian' : settings.theme
  const boardTheme = boardThemes.find(([, light, dark]) => light === settings.light && dark === settings.dark)?.[0] ?? 'Custom'
  const trimmed = query.trim().toLowerCase()
  const matches = categories.filter(([, , ru, english, terms]) => (ru + ' ' + english + ' ' + terms).toLowerCase().includes(trimmed))
  const visible = (id: string) => trimmed ? matches.some(row => row[0] === id) : id === category
  const range = (label: string, key: 'glow' | 'opacity' | 'blur' | 'ambient' | 'motion' | 'scale', min = 0, max = 100) =>
    <Field label={label + ' · ' + look[key] + (key === 'blur' ? ' px' : '%')}><input type="range"
      min={min} max={max} value={look[key]} onChange={e => updateLook(key, Number(e.target.value))} /></Field>
  return <><PageHeader title={t('Настройки', 'Settings')} subtitle={t('Интерфейс, доска и локальные ресурсы', 'Interface, board and local resources')} />
    <div className="settings-layout">
      <aside className="settings-navigation panel"><div className="search"><Search size={15} /><input type="search" placeholder="Поиск настроек"
        aria-label="Поиск настроек" value={query} onChange={e => setQuery(e.target.value)} /></div>
        {matches.map(([id, Icon, ru, english]) => <button key={id} className={'nav-item ' + (category === id && !trimmed ? 'active' : '')}
          onClick={() => { setCategory(id); setQuery('') }}><Icon size={17} />{t(ru, english)}</button>)}
        {matches.length === 0 && <p className="muted small">Настройки не найдены</p>}
      </aside>
      <div className="settings-sections">
      <section hidden={!visible('profile')} className="panel stack"><h2><UserRound size={18} /> {t('Профиль', 'Profile')}</h2>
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
      <section hidden={!visible('appearance')} className="panel stack"><h2><Palette size={18} /> {t('Оформление', 'Appearance')}</h2>
        <div className="theme-picker">{themes.map(id => <button key={id} className={'theme-swatch swatch-' + id} aria-pressed={theme === id} onClick={() => update('theme', id)}>
          <span><i /><i /><i /></span><strong>{id}</strong></button>)}</div>
        <div className="row wrap accent-picker">{['#b6f75a', '#2dd4bf', '#8b5cf6', '#e89b65', '#6caaff', '#fb8cab'].map(color =>
          <button key={color} title={color} aria-label={'Цвет акцента ' + color} aria-pressed={settings.accent === color}
            style={{ backgroundColor: color }} onClick={() => update('accent', color)} />)}</div>
        <Field label={t('Акцент', 'Accent')}><input type="color" value={settings.accent} onChange={e => update('accent', e.target.value)} /></Field>
        {theme === 'Custom' && <div className="form-grid">
          <Field label="Фон"><input type="color" value={look.background} onChange={e => updateLook('background', e.target.value)} /></Field>
          <Field label="Поверхность"><input type="color" value={look.surface} onChange={e => updateLook('surface', e.target.value)} /></Field></div>}
        <div className="form-grid">
          {range('Свечение', 'glow')}{range('Непрозрачность поверхностей', 'opacity', 60, 100)}
          {range('Размытие', 'blur', 0, 18)}{range('Фоновые эффекты', 'ambient')}
          {range('Скорость анимаций', 'motion', 0, 150)}{range('Масштаб интерфейса', 'scale', 85, 130)}
        </div>
        <Toggle label="Уменьшенное движение" value={look.motion === 0} onChange={v => updateLook('motion', v ? 0 : 100)} />
        <Toggle label="Компактный интерфейс" value={look.compact} onChange={v => updateLook('compact', v)} />
      </section>
      <section hidden={!visible('board')} className="panel stack"><h2><Monitor size={18} /> {t('Доска и фигуры', 'Board and pieces')}</h2>
        <div className="theme-picker board-themes">{[...boardThemes, ['Custom', settings.light, settings.dark] as const].map(([id, light, dark]) =>
          <button key={id} aria-pressed={id === boardTheme} onClick={() => {
            if (id !== 'Custom') patch({ light, dark })
            else document.querySelector<HTMLInputElement>('[data-board-custom]')?.focus()
          }}><span className={'board-swatch texture-' + id.toLowerCase()} style={{ '--sw-light': light, '--sw-dark': dark } as React.CSSProperties} /><strong>{id}</strong></button>)}</div>
        <div className="form-grid"><Field label={t('Светлые клетки', 'Light squares')}><input type="color" value={settings.light} onChange={e => update('light', e.target.value)} /></Field>
          <Field label={t('Тёмные клетки', 'Dark squares')}><input data-board-custom type="color" value={settings.dark} onChange={e => update('dark', e.target.value)} /></Field></div>
        <div className="theme-picker piece-themes">{[...pieceSets, 'symbols' as const].map(id =>
          <button key={id} aria-pressed={settings.pieces === id} onClick={() => update('pieces', id)}>
            <span className="pieces-preview"><Piece code="wN" set={id} /><Piece code="bQ" set={id} /></span><strong>{id === 'symbols' ? 'Символы' : id}</strong></button>)}</div>
        <NumberField label={t('Размер доски, %', 'Board size, %')} value={settings.boardScale} min={60} max={125} onChange={v => update('boardScale', v)} />
        <NumberField label={t('Ширина панели, px', 'Panel width, px')} value={settings.panel} min={260} max={440} onChange={v => update('panel', v)} />
        <NumberField label={t('Анимация, мс', 'Animation, ms')} value={settings.animation} min={0} max={700} onChange={v => update('animation', v)} />
        {([['notation', 'Координаты', 'Coordinates'], ['last', 'Последний ход', 'Last move'], ['legal', 'Доступные ходы', 'Legal moves'],
          ['drag', 'Перетаскивание', 'Drag and drop'], ['showPanel', 'Показывать панель игры', 'Show game panel'], ['sidebar', 'Разворачивать навигацию', 'Expand navigation']] as const)
          .map(([key, ru, english]) => <Toggle key={key} label={t(ru, english)} value={settings[key]} onChange={v => update(key, v)} />)}</section>
      <section hidden={!visible('audio')} className="panel stack"><h2><Volume2 size={18} /> {t('Звук и клавиши', 'Sound and keys')}</h2>
        <Toggle label={t('Звуки ходов', 'Move sounds')} value={settings.sounds} onChange={v => update('sounds', v)} />
        <Field label={t('Громкость', 'Volume') + ' · ' + settings.volume + '%'}><input type="range" min={0} max={100} value={settings.volume} onChange={e => update('volume', Number(e.target.value))} /></Field>
        <Field label="Звуковой профиль"><select value={look.soundProfile} onChange={e => {
          updateLook('soundProfile', e.target.value as Appearance['soundProfile']); sound('move')
        }}><option value="studio">Студия</option><option value="wood">Дерево</option><option value="digital">Цифровой</option></select></Field>
        <details><summary>Громкость событий</summary><div className="form-grid detail-body">{Object.entries(soundEvents).map(([key, label]) => {
          const id = key as SoundEvent
          return <Field key={id} label={label + ' · ' + (look.soundLevels[id] ?? 100) + '%'}><input type="range" min={0} max={100}
            value={look.soundLevels[id] ?? 100} onChange={e => updateLook('soundLevels', { ...look.soundLevels, [id]: Number(e.target.value) })} onPointerUp={() => sound(id)} /></Field>
        })}</div></details>
        {([['fullscreen', 'Полноэкранный режим', 'Fullscreen'], ['flip', 'Перевернуть доску', 'Flip board'], ['pause', 'Пауза партии', 'Pause game']] as const).map(([id, ru, english]) =>
          <Field label={t(ru, english)} key={id}><input readOnly value={settings.keys[id] === ' ' ? 'Пробел' : settings.keys[id]} onKeyDown={e => {
            if (e.key === 'Tab' || e.ctrlKey || e.metaKey || e.altKey) return
            e.preventDefault(); update('keys', { ...settings.keys, [id]: e.key })
          }} /></Field>)}
        <button className="text-button" onClick={() => update('keys', defaults.keys)}>{t('Восстановить клавиши', 'Reset keys')}</button></section>
      <section hidden={!visible('guide')} className="panel stack"><h2><SlidersHorizontal size={18} /> {t('Помощник', 'Assistant')}</h2>
        {Object.entries(guideLabels).map(([key, label]) => <Toggle key={key} label={label} value={settings.guide[key as keyof Guide]}
          onChange={value => update('guide', { ...settings.guide, [key]: value })} />)}</section>
      <section hidden={!visible('data')} className="panel stack"><h2><FolderOpen size={18} /> {t('Локальные ресурсы', 'Local resources')}</h2>
        <div className="row wrap"><span className="tag">Stockfish · {engines[0] ? t('доступен', 'available') : '—'}</span>
          <span className="tag">Maia · {engines[1] ? t('доступна', 'available') : '—'}</span></div>
        <Field label={t('Папка таблиц Syzygy', 'Syzygy tables folder')}><input value={settings.syzygy} onChange={e => update('syzygy', e.target.value)} placeholder="D:\Syzygy" /></Field>
        {isTauri() && <button className="secondary" onClick={() => void open({ directory: true, multiple: false }).then(folder => {
          if (typeof folder === 'string') update('syzygy', folder)
        }).catch(error => useLab.getState().notify(String(error), 'error'))}><FolderOpen size={16} /> {t('Выбрать папку', 'Browse')}</button>}
        {path && <div className="subsection stack"><h3>SQLite</h3><code className="small break-word">{path}\chess-lab.sqlite3</code></div>}
      </section>
      </div>
    </div>
  </>
}

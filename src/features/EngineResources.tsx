import { useEffect, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { clearEngineCache, engineCacheBytes, stopCalculations } from '../core/engine'
import { useLab } from '../core/store'
import type { EngineEntry } from '../core/types'
import { Dialog, Empty, Field } from '../ui/common'

const labels: Record<string, string> = { Lightweight: 'Лёгкие', Classic: 'Классические', NNUE: 'NNUE',
  'Neural GPU': 'Нейросеть · GPU', 'Human-like': 'Человекоподобные', Personality: 'С характером', Experimental: 'Экспериментальные' }
export function engineCategory(value?: string) { return labels[value ?? ''] ?? 'Сторонний UCI-движок' }
export function sizeLabel(bytes: number) {
  const units = ['Б', 'КиБ', 'МиБ', 'ГиБ']
  const index = bytes > 0 ? Math.min(3, Math.floor(Math.log(bytes) / Math.log(1024))) : 0
  return (bytes / 1024 ** index).toLocaleString('ru-RU', { maximumFractionDigits: 1 }) + ' ' + units[index]
}
export async function refreshEngineInventory() {
  const engineInventory = await invoke<EngineEntry[]>('engine_inventory')
  useLab.setState({ engineInventory })
  return engineInventory
}

type Candidate = { id: string; name: string; category: string; version: string; license: string; source: string; downloadBytes?: number;
  installedBytes?: number; weights?: string; sha256?: string; files?: unknown[]; previous?: boolean }
const light = (row: Candidate) => ['Lightweight', 'Classic'].includes(row.category)
const releaseKey = (row: Candidate) => row.previous ? row.id + '@' + row.version : row.id
export function EngineCatalogPanel({ entries, onInstall }: { entries: EngineEntry[]; onInstall: (versions: [string, string][]) => Promise<void> }) {
  const [catalog, setCatalog] = useState<Candidate[]>([])
  const [filter, setFilter] = useState('')
  const [category, setCategory] = useState('')
  const [selection, setSelection] = useState<Candidate[]>()
  const [checked, setChecked] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  useEffect(() => { if (isTauri()) void invoke<Candidate[]>('engine_catalog').then(setCatalog).catch(error => setStatus(String(error))) }, [])
  const visible = catalog.filter(row => (!category || (category === 'Lightweight' ? light(row) : row.category === category)) &&
    row.name.toLowerCase().includes(filter.trim().toLowerCase()))
  const installed = new Set(catalog.filter(row => entries.some(entry => entry.id === row.id &&
    entry.versions?.some(release => release.version === row.version))).map(releaseKey))
  async function install() {
    if (!selection) return
    const ids = selection.map(releaseKey)
    setSelection(undefined); setBusy(true); setStatus('Загрузка закреплённых сборок и проверка UCI…')
    try {
      const result = await invoke<[string, string | null, string | null][]>('engine_install', { ids })
      const ready = new Set(result.filter(([, path]) => path).map(([key]) => key))
      await onInstall(selection.filter(row => ready.has(releaseKey(row))).map(row => [row.id, row.version]))
      setStatus(result.map(([id, path, error]) => id + ' · ' + (path ? 'файлы готовы, результат UCI в библиотеке' : error)).join('\n'))
    } catch (error) { setStatus(String(error)) } finally { setBusy(false) }
  }
  return <section className="panel stack">
    <div className="form-grid">
      <Field label="Поиск по каталогу"><input value={filter} onChange={e => setFilter(e.target.value)} /></Field>
      <Field label="Категория"><select value={category} onChange={e => setCategory(e.target.value)}><option value="">Все категории</option>
        {[...new Set(['Lightweight', ...catalog.map(row => row.category)])].map(key => <option value={key} key={key}>{engineCategory(key)}</option>)}
      </select></Field>
    </div>
    <div className="row wrap">
      <button className="secondary" disabled={busy || !catalog.some(row => light(row) && !row.previous && !installed.has(releaseKey(row)))}
        onClick={() => setSelection(catalog.filter(row => light(row) && !row.previous && !installed.has(releaseKey(row))))}>Установить лёгкую подборку</button>
      <button className="secondary" disabled={busy || !checked.some(id => !installed.has(id))}
        onClick={() => setSelection(catalog.filter(row => checked.includes(releaseKey(row)) && !installed.has(releaseKey(row))))}>Установить выбранные</button>
    </div>
    {status && <div className="game-state coach-status" role="status">{status}</div>}
    {visible.map(row => <div key={releaseKey(row)} className="record-line">
      <span className="resource-record"><strong>{row.name} · {row.version}</strong><small>{engineCategory(row.category)} · UCI · {row.license} · {sizeLabel(row.downloadBytes ?? 0)}</small>
        <a className="text-button" href={row.source} target="_blank" rel="noreferrer">Источник и лицензия</a></span>
      {!installed.has(releaseKey(row)) && <input type="checkbox" aria-label={'Выбрать ' + row.name + ' ' + row.version}
        checked={checked.includes(releaseKey(row))} disabled={busy}
        onChange={event => setChecked(list => event.target.checked ? [...list, releaseKey(row)] : list.filter(id => id !== releaseKey(row)))} />}
      <button className="secondary" disabled={installed.has(releaseKey(row)) || busy} onClick={() => setSelection([row])}>
        {installed.has(releaseKey(row)) ? 'Загружен' : entries.some(entry => entry.id === row.id) && !row.previous ? 'Обновить' : 'Установить'}</button>
    </div>)}
    {!visible.length && <Empty>Доступных записей по этим фильтрам нет.</Empty>}
    {selection && <Dialog title="Установка движков" close={() => setSelection(undefined)}><div className="modal-body stack">
      <p className="small">Скачать {sizeLabel(selection.reduce((sum, row) => sum + (row.downloadBytes ?? 0), 0))} и проверить ответы UCI.</p>
      {selection.map(row => <div key={releaseKey(row)}><strong>{row.name} · {row.version}</strong><p className="small muted engine-path">{row.source}</p>
        <p className="small muted">CPU · UCI · {row.installedBytes ? 'около ' + sizeLabel(row.installedBytes) + ' после распаковки' : 'размер распаковки неизвестен'}{row.weights ? ' · веса входят в архив' : ''}</p>
        <small className="muted">{row.files ? 'Закреплённые объекты Git' : row.sha256 ? 'SHA-256 релиза' : 'Размер официального файла и локальный SHA-256'}</small></div>)}
      <button className="primary" onClick={() => void install()}>Скачать и проверить</button>
    </div></Dialog>}
  </section>
}

type Audit = { categories: Record<string, number>; engines: Record<string, number>; free: number; library: string;
  duplicates: { sha256: string; paths: string[]; bytes: number }[]; locations: { kind: string; path: string }[] }
type Removable = { path: string; bytes: number; files: { path: string; bytes: number }[] }
const storageLabels: Record<string, string> = { runtimeApp: 'Приложение', engines: 'Файлы движков', weights: 'Шахматные веса',
  runtime: 'Python и зависимости', cuda: 'CUDA-библиотеки', openings: 'База дебютов', puzzles: 'База задач', sqlite: 'SQLite и журналы',
  temporary: 'Временные файлы', backups: 'Резервные копии', archives: 'Архивы загрузок' }

export function EngineStoragePanel() {
  const [audit, setAudit] = useState<Audit>()
  const [cache, setCache] = useState(engineCacheBytes)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [verification, setVerification] = useState<{ id: string; version: string; issues: string[] }[]>()
  const [cleanup, setCleanup] = useState<Removable[]>()
  const [unused, setUnused] = useState(false)
  const [moveTo, setMoveTo] = useState('')
  const [repair, setRepair] = useState('')
  const call = <T,>(action: string, selection?: string) => invoke<T>('resource_storage', { action, selection })
  async function operate(task: () => Promise<void>) {
    setBusy(true); setStatus('')
    try { await task() } catch (error) { setStatus(String(error)) } finally { setBusy(false) }
  }
  async function scan() { setAudit(await call<Audit>('audit')); setCache(engineCacheBytes()) }
  useEffect(() => { if (isTauri()) void operate(scan) }, [])
  async function selectDisk() {
    const path = await open({ directory: true, multiple: false })
    if (typeof path === 'string') setMoveTo(path)
  }
  return <section className="panel stack">
    <div className="row wrap">
      <button className="secondary" disabled={busy} onClick={() => void operate(scan)}>Обновить аудит</button>
      <button className="secondary" disabled={busy} onClick={() => void operate(async () => setVerification(await call('verify')))}>Проверить целостность</button>
      <button className="secondary" disabled={busy} onClick={() => void operate(async () => { setUnused(false); setCleanup(await call('preview')) })}>Очистить временные файлы</button>
      <button className="secondary" disabled={busy} onClick={() => void operate(async () => { setUnused(true); setCleanup(await call('unused')) })}>Найти неиспользуемые сборки</button>
      <button className="secondary" onClick={() => { clearEngineCache(); setCache(0) }}>Очистить кэш анализа</button>
      <button className="secondary" disabled={busy} onClick={() => void selectDisk()}>Перенести библиотеку</button>
    </div>
    {busy && <p className="muted" role="status">Выполняется операция с хранилищем…</p>}
    {status && <p className="game-state" role="status">{status}</p>}
    {audit && <>
      <div className="row between"><strong>Хранилище</strong><small>Свободно {sizeLabel(audit.free)}</small></div>
      <small className="mono muted engine-path">{audit.library}</small>
      <div className="form-grid">{Object.entries(storageLabels).map(([key, label]) =>
        <div className="row between" key={key}><span>{label}</span><strong>{sizeLabel(audit.categories[key] ?? 0)}</strong></div>)}
        <div className="row between"><span>Кэш анализа в памяти</span><strong>{sizeLabel(cache)}</strong></div>
        <div className="row between"><span>Всего в аудите</span><strong>{sizeLabel(Object.values(audit.categories).reduce((sum, bytes) => sum + bytes, 0))}</strong></div>
      </div>
      <details><summary>Размеры ресурсов по движкам</summary>{Object.entries(audit.engines).sort().map(([id, bytes]) =>
        <div className="record-line" key={id}><span>{id}</span><strong>{sizeLabel(bytes)}</strong></div>)}</details>
      <details><summary>Совпадающие файлы по SHA-256 · {audit.duplicates.length} групп</summary>{audit.duplicates.map(row =>
        <div className="record-line" key={row.sha256}><span>{row.paths.map(path => <small className="engine-path" key={path}>{path}</small>)}</span><strong>{sizeLabel(row.bytes)}</strong></div>)}</details>
      <details><summary>Расположение файлов</summary>{audit.locations.map(row => <p className="small muted mono engine-path" key={row.kind}>{row.path}</p>)}</details>
    </>}
    {verification && <details open><summary>Проверка управляемой библиотеки · {verification.length} записей</summary>
      {verification.map(row => <div className="record-line" key={row.id + '@' + row.version}>
        <span className="resource-record"><strong>{row.id} · {row.version}</strong><small>{row.issues.length ? row.issues.join(', ') : 'Контрольные суммы совпадают'}</small></span>
        {!!row.issues.length && <button className="secondary" onClick={() => setRepair(row.id + '@' + row.version)}>Восстановить</button>}
      </div>)}</details>}
    {cleanup && <Dialog title={unused ? 'Неиспользуемые сборки' : 'Просмотр временных файлов'} close={() => setCleanup(undefined)}><div className="modal-body stack">
      {!cleanup.length && <Empty>{unused ? 'Удалённых из библиотеки сборок без ссылок из партий и пресетов нет.' : 'Временных каталогов старше 24 часов нет.'}</Empty>}
      {cleanup.map(row => <details key={row.path}><summary>{row.path} · {sizeLabel(row.bytes)}</summary>
        {row.files.map(item => <p className="small engine-path" key={item.path}>{item.path} · {sizeLabel(item.bytes)}</p>)}
        <button className="secondary danger" disabled={busy} onClick={() => void operate(async () => {
          const result = await call<{ removed: number }>(unused ? 'remove-unused' : 'cleanup', row.path)
          if (unused) await refreshEngineInventory()
          setCleanup(await call(unused ? 'unused' : 'preview')); await scan(); setStatus('Удалено ' + sizeLabel(result.removed))
        })}>Подтвердить удаление этой папки</button>
      </details>)}
    </div></Dialog>}
    {moveTo && <Dialog title="Перенос библиотеки" close={() => setMoveTo('')}><div className="modal-body stack">
      <p className="engine-path">{moveTo}</p><p className="muted">Вычисления будут остановлены. Приложение переключится на новую папку после сверки SHA-256. Исходная копия сохранится.</p>
      <button className="primary" onClick={() => { const target = moveTo; setMoveTo(''); void operate(async () => {
        stopCalculations()
        await invoke('stop_engine_tasks', { engine: null })
        await call('move', target); await refreshEngineInventory(); await scan()
      }) }}>Копировать и переключить</button>
    </div></Dialog>}
    {repair && <Dialog title="Восстановление движка" close={() => setRepair('')}><div className="modal-body stack">
      <p>{repair} · загрузить закреплённую сборку и сохранить текущую папку в резервной копии.</p>
      <button className="primary" onClick={() => { const id = repair; setRepair(''); void operate(async () => {
        await invoke('stop_engine_tasks', { engine: id.split('@')[0] }); await call('repair', id)
        await refreshEngineInventory(); setVerification(await call('verify')); await scan()
      }) }}>Подтвердить восстановление</button>
    </div></Dialog>}
  </section>
}

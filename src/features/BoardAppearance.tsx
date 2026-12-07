import { useMemo, useState } from 'react'
import { Archive, Download, FolderOpen, Image as ImageIcon, Pencil, RotateCcw, Trash2, Upload } from 'lucide-react'
import { useLab } from '../core/store'
import { Piece, Dialog, Field, IconButton, en } from '../ui/common'
import { boardThemes, pieceSets } from '../ui/appearance'
import type { CustomTheme } from '../core/types'
import {
  PIECE_CODES, boardThemeFromFiles, buildChesspackTheme, exportThemeFiles, imageDataUrl,
  piecesFromFiles, piecesFromMapping, pieceCodeFor, svgDataUrl, type AssetFile, type PieceCode,
} from '../core/themes'
import { readZip, writeZip } from '../core/zip'
import { optimizeTheme } from '../ui/theme-assets'

function fileToAsset(file: File): Promise<AssetFile> {
  return file.arrayBuffer().then(buffer => ({ name: file.webkitRelativePath || file.name, data: new Uint8Array(buffer) }))
}

function pickFiles(accept: string, multiple: boolean, directory: boolean): Promise<File[]> {
  return new Promise(resolve => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.multiple = multiple
    if (directory) input.setAttribute('webkitdirectory', '')
    input.onchange = () => resolve(input.files ? Array.from(input.files) : [])
    input.click()
  })
}

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const svgTile = (color: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${color}"/>` +
  `<rect width="64" height="64" fill="url(#g)"/><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
  `<stop offset="0" stop-color="#ffffff" stop-opacity="0.10"/><stop offset="1" stop-color="#000000" stop-opacity="0.08"/></linearGradient></defs></svg>`

const previewSvg = (light: string, dark: string) => {
  let cells = ''
  for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
    const color = (row + col) % 2 ? dark : light
    cells += `<rect x="${col * 8}" y="${row * 8}" width="8" height="8" fill="${color}"/>`
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${cells}</svg>`
}

export function BoardAppearance() {
  const settings = useLab(state => state.settings[0])
  const patch = useLab(state => state.patchSettings)
  const themes = useLab(state => state.themes)
  const put = useLab(state => state.put)
  const remove = useLab(state => state.remove)
  const notify = (message: string, type: 'ok' | 'error' = 'ok') => useLab.getState().notify(message, type)
  const [preview, setPreview] = useState<CustomTheme | null>(null)
  const [rename, setRename] = useState<CustomTheme | null>(null)
  const [mapping, setMapping] = useState<{ name: string; files: AssetFile[] } | null>(null)
  const t = (ru: string, english: string) => en(settings.language, ru, english)

  const boardThemesList = useMemo(() => themes.filter(theme => theme.board), [themes])
  const pieceThemesList = useMemo(() => themes.filter(theme => theme.pieces), [themes])

  const apply = (theme: CustomTheme) => {
    useLab.getState().put('themes', theme)
    if (theme.board) patch({ customBoard: theme.id })
    if (theme.pieces) patch({ pieces: 'custom', customPieces: theme.id })
    setPreview(null)
    notify('Оформление применено')
  }

  const handleImportBoard = async () => {
    const files = await pickFiles('image/png,image/jpeg,image/webp,image/svg+xml', true, false)
    if (!files.length) return
    if (files.length > 2) { notify('Выберите одно изображение или две текстуры (светлая и тёмная).', 'error'); return }
    const assets = await Promise.all(files.map(fileToAsset))
    const result = boardThemeFromFiles(assets, 'Доска')
    if (!result.ok) { notify(result.error, 'error'); return }
    try { setPreview(await optimizeTheme(result.theme)) } catch (error) { notify(String(error), 'error') }
  }

  const importPiecesAssets = async (assets: AssetFile[]) => {
    const images = assets.filter(file => /\.(svg|png|webp)$/i.test(file.name))
    const result = piecesFromFiles(images, 'Фигуры')
    if (result.ok) { try { setPreview(await optimizeTheme(result.theme)) } catch (error) { notify(String(error), 'error') }; return }
    setMapping({ name: 'Фигуры', files: images })
  }

  const handleImportPiecesZip = async () => {
    const files = await pickFiles('.zip,application/zip', false, false)
    if (!files.length) return
    try {
      const entries = await readZip(await files[0].arrayBuffer())
      await importPiecesAssets(entries)
    } catch (error) { notify(String(error), 'error') }
  }

  const handleImportPiecesFolder = async () => {
    const files = await pickFiles('image/png,image/webp,image/svg+xml', true, true)
    if (!files.length) return
    await importPiecesAssets(await Promise.all(files.map(fileToAsset)))
  }

  const handleImportPack = async () => {
    const files = await pickFiles('.chesspack,.zip,application/zip', false, false)
    if (!files.length) return
    try {
      const entries = await readZip(await files[0].arrayBuffer())
      const result = buildChesspackTheme(entries, files[0].name.replace(/\.(chesspack|zip)$/i, ''))
      if (!result.ok) { notify(result.error, 'error'); return }
      setPreview(await optimizeTheme(result.theme))
    } catch (error) { notify(String(error), 'error') }
  }

  const exportTheme = (theme: CustomTheme) => {
    try { downloadBlob(writeZip(exportThemeFiles(theme)), theme.name.replace(/[^\w\-]+/g, '_') + '.chesspack') }
    catch (error) { notify(String(error), 'error') }
  }

  const exportCurrent = () => {
    const board = themes.find(row => row.id === settings.customBoard)
    const pieces = themes.find(row => row.id === settings.customPieces)
    if (!board && !pieces) { notify('Выберите пользовательскую доску или фигуры для экспорта.', 'error'); return }
    const theme: CustomTheme = {
      id: 'export', name: 'Оформление', kind: board && pieces ? 'full' : board ? 'board' : 'pieces', createdAt: Date.now(),
      board: board?.board, pieces: pieces?.pieces,
    }
    exportTheme(theme)
  }

  const downloadSample = async () => {
    try {
      const pieces: Record<string, string> = {}
      for (const code of PIECE_CODES) {
        const response = await fetch('/pieces/classic/' + code + '.svg')
        if (!response.ok) throw new Error('Не удалось загрузить фигуру ' + code)
        pieces[code] = svgDataUrl(await response.text())
      }
      const theme: CustomTheme = {
        id: 'sample', name: 'Пример оформления', kind: 'full', createdAt: Date.now(),
        author: 'CHESS LAB', version: '1.0',
        board: { light: svgDataUrl(svgTile('#f0d9b5')), dark: svgDataUrl(svgTile('#b58863')) },
        pieces,
        preview: svgDataUrl(previewSvg('#f0d9b5', '#b58863')),
      }
      downloadBlob(writeZip(exportThemeFiles(theme)), 'Пример-оформления.chesspack')
    } catch (error) { notify(String(error), 'error') }
  }

  const restoreDefault = () => {
    patch({ customBoard: '', customPieces: '', pieces: 'classic', light: '#d6d9dc', dark: '#637b8b' })
    notify('Стандартное оформление восстановлено')
  }

  const selectBoard = (id: string, light?: string, dark?: string) => {
    if (light && dark) patch({ light, dark, customBoard: '' })
    else patch({ customBoard: id })
  }

  return <>
    <div className="theme-picker board-themes">
      {boardThemes.map(([id, light, dark]) =>
        <button key={id} aria-pressed={!settings.customBoard && settings.light === light && settings.dark === dark} onClick={() => selectBoard(id, light, dark)}>
          <span className="board-swatch" style={{ '--sw-light': light, '--sw-dark': dark } as React.CSSProperties} /><strong>{id}</strong></button>)}
      <button aria-pressed={!settings.customBoard && !boardThemes.some(([, l, d]) => l === settings.light && d === settings.dark)}
        onClick={() => document.querySelector<HTMLInputElement>('[data-board-custom]')?.focus()}>
        <span className="board-swatch" style={{ '--sw-light': settings.light, '--sw-dark': settings.dark } as React.CSSProperties} /><strong>Custom</strong></button>
      {boardThemesList.map(theme =>
        <button key={theme.id} aria-pressed={settings.customBoard === theme.id} onClick={() => selectBoard(theme.id)} title={theme.name}>
          <span className={'board-swatch-image' + (theme.board!.full ? ' full' : '')}>{theme.board!.full
            ? <img src={theme.board!.full} alt="" />
            : <>{[theme.board!.light, theme.board!.dark, theme.board!.dark, theme.board!.light].map((src, i) => <img key={i} src={src} alt="" />)}</>}</span>
          <strong>{theme.name}</strong></button>)}
    </div>
    <div className="form-grid">
      <Field label={t('Светлые клетки', 'Light squares')}><input type="color" value={settings.light} onChange={e => patch({ light: e.target.value, customBoard: '' })} /></Field>
      <Field label={t('Тёмные клетки', 'Dark squares')}><input data-board-custom type="color" value={settings.dark} onChange={e => patch({ dark: e.target.value, customBoard: '' })} /></Field>
    </div>
    <div className="theme-picker piece-themes">
      {[...pieceSets, 'symbols' as const].map(id =>
        <button key={id} aria-pressed={settings.pieces === id && !settings.customPieces} onClick={() => patch({ pieces: id, customPieces: '' })}>
          <span className="pieces-preview"><Piece code="wN" set={id} /><Piece code="bQ" set={id} /></span><strong>{id === 'symbols' ? 'Символы' : id}</strong></button>)}
      {pieceThemesList.map(theme =>
        <button key={theme.id} aria-pressed={settings.pieces === 'custom' && settings.customPieces === theme.id}
          onClick={() => patch({ pieces: 'custom', customPieces: theme.id })} title={theme.name}>
          <span className="pieces-preview"><Piece code="wN" set={theme.id} /><Piece code="bQ" set={theme.id} /></span><strong>{theme.name}</strong></button>)}
    </div>

    <div className="subsection stack">
      <h3>{t('Пользовательское оформление', 'Custom appearance')}</h3>
      <div className="row wrap">
        <button className="secondary" onClick={() => void handleImportBoard()}><ImageIcon size={15} /> {t('Импорт доски', 'Import board')}</button>
        <button className="secondary" onClick={() => void handleImportPiecesZip()}><Archive size={15} /> {t('Импорт фигур', 'Import pieces')}</button>
        <button className="secondary" onClick={() => void handleImportPiecesFolder()}><FolderOpen size={15} /> {t('Фигуры из папки', 'Pieces from folder')}</button>
        <button className="secondary" onClick={() => void handleImportPack()}><Upload size={15} /> {t('Импорт оформления', 'Import pack')}</button>
        <button className="secondary" onClick={exportCurrent}><Download size={15} /> {t('Экспорт оформления', 'Export pack')}</button>
        <button className="secondary" onClick={() => void downloadSample()}><Download size={15} /> {t('Скачать пример', 'Sample pack')}</button>
        <button className="secondary" onClick={restoreDefault}><RotateCcw size={15} /> {t('Стандартное', 'Restore default')}</button>
      </div>
      {themes.length > 0 && <div className="custom-themes stack">
        {themes.map(theme => <div key={theme.id} className="custom-theme-row">
          <span className="custom-theme-preview">{theme.preview ? <img src={theme.preview} alt="" /> : <ImageIcon size={16} />}</span>
          <span className="custom-theme-name">{theme.name}<small>{theme.kind === 'board' ? 'Доска' : theme.kind === 'pieces' ? 'Фигуры' : 'Полный набор'}</small></span>
          <div className="row">
            <IconButton title={t('Экспорт', 'Export')} action={() => exportTheme(theme)}><Download size={15} /></IconButton>
            <IconButton title={t('Переименовать', 'Rename')} action={() => setRename(theme)}><Pencil size={15} /></IconButton>
            <IconButton title={t('Удалить', 'Delete')} action={() => {
              remove('themes', theme.id)
              if (settings.customBoard === theme.id) patch({ customBoard: '' })
              if (settings.customPieces === theme.id) patch({ pieces: 'classic', customPieces: '' })
            }}><Trash2 size={15} /></IconButton>
          </div>
        </div>)}
      </div>}
    </div>

    {preview && <PreviewDialog theme={preview} name={preview.name} onChangeName={name => setPreview({ ...preview, name })}
      onApply={() => apply(preview)} onCancel={() => setPreview(null)} />}
    {rename && <RenameDialog theme={rename} onApply={name => { put('themes', { ...rename, name }); setRename(null) }} onCancel={() => setRename(null)} />}
    {mapping && <MappingDialog name={mapping.name} files={mapping.files} onApply={theme => { void optimizeTheme(theme).then(setPreview).catch(error => notify(String(error), 'error')) }} onCancel={() => setMapping(null)} />}
  </>
}

function PreviewDialog({ theme, name, onChangeName, onApply, onCancel }: {
  theme: CustomTheme; name: string; onChangeName: (name: string) => void; onApply: () => void; onCancel: () => void
}) {
  return <Dialog title="Предпросмотр оформления" close={onCancel}>
    <div className="modal-body stack">
      <Field label="Название"><input value={name} onChange={e => onChangeName(e.target.value)} data-initial-focus /></Field>
      {theme.preview && <img src={theme.preview} alt="" className="theme-preview-img" />}
      {theme.board && !theme.preview && <BoardSwatch theme={theme} />}
      {theme.pieces && <div className="theme-pieces-grid">{PIECE_CODES.map(code => <span key={code} className="theme-piece-cell"><img src={theme.pieces![code]} alt={code} title={code} /></span>)}</div>}
      <div className="row">
        <button className="primary" onClick={onApply}>Применить</button>
        <button className="secondary" onClick={onCancel}>Отмена</button>
      </div>
    </div>
  </Dialog>
}

function BoardSwatch({ theme }: { theme: CustomTheme }) {
  if (theme.board?.full) return <img src={theme.board.full} alt="" className="theme-preview-img" />
  const light = theme.board?.light ?? '#f0d9b5'
  const dark = theme.board?.dark ?? '#b58863'
  return <div className="board-swatch-image full">{Array.from({ length: 8 }, (_, row) => Array.from({ length: 8 }, (_, col) => {
    const src = (row + col) % 2 ? dark : light
    return <img key={col} src={src} alt="" />
  }))}</div>
}

function RenameDialog({ theme, onApply, onCancel }: { theme: CustomTheme; onApply: (name: string) => void; onCancel: () => void }) {
  const [name, setName] = useState(theme.name)
  return <Dialog title="Переименовать набор" close={onCancel}>
    <div className="modal-body stack">
      <Field label="Название"><input value={name} onChange={e => setName(e.target.value)} data-initial-focus /></Field>
      <div className="row">
        <button className="primary" onClick={() => { const trimmed = name.trim().slice(0, 60); if (trimmed) onApply(trimmed) }}>Сохранить</button>
        <button className="secondary" onClick={onCancel}>Отмена</button>
      </div>
    </div>
  </Dialog>
}

function MappingDialog({ name, files, onApply, onCancel }: {
  name: string; files: AssetFile[]; onApply: (theme: CustomTheme) => void; onCancel: () => void
}) {
  const options = files.map(file => ({ name: file.name.split('/').pop()!, dataUrl: imageDataUrl(file) }))
  const [selection, setSelection] = useState<Record<PieceCode, number>>(() => {
    const initial = {} as Record<PieceCode, number>
    for (const code of PIECE_CODES) {
      const index = files.findIndex(file => pieceCodeFor(file.name) === code)
      initial[code] = index
    }
    return initial
  })
  const ready = PIECE_CODES.every(code => selection[code] >= 0 && options[selection[code]]?.dataUrl.ok)
  return <Dialog title="Сопоставление фигур" close={onCancel}>
    <div className="modal-body stack">
      <p className="muted small">Укажите, какое изображение соответствует каждой фигуре.</p>
      <div className="mapping-grid">{PIECE_CODES.map(code => {
        const value = selection[code]
        const preview = value >= 0 && options[value]?.dataUrl.ok ? (options[value].dataUrl as { ok: true; theme: string }).theme : ''
        return <label key={code} className="mapping-row">
          <span className="mapping-code">{code}</span>
          <select value={value} onChange={e => setSelection(prev => ({ ...prev, [code]: Number(e.target.value) }))}>
            <option value={-1}>—</option>
            {options.map((option, i) => <option key={i} value={i}>{option.name}</option>)}
          </select>
          <span className="mapping-thumb">{preview ? <img src={preview} alt="" /> : <span />}</span>
        </label>
      })}</div>
      <div className="row">
        <button className="primary" disabled={!ready} onClick={() => {
          const mapping = {} as Record<PieceCode, string>
          for (const code of PIECE_CODES) mapping[code] = (options[selection[code]].dataUrl as { ok: true; theme: string }).theme
          const result = piecesFromMapping(mapping, name)
          if (result.ok) onApply(result.theme)
        }}>Применить</button>
        <button className="secondary" onClick={onCancel}>Отмена</button>
      </div>
    </div>
  </Dialog>
}

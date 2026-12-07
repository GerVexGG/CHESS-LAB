import type { CustomTheme, Settings } from './types'

// Логика импорта/валидации пользовательских досок и фигур. Без зависимостей и DOM,
// чтобы покрывать юнит-тестами. Растровую оптимизацию выполняет ui/theme-assets.ts.

export const PIECE_CODES = ['wK', 'wQ', 'wR', 'wB', 'wN', 'wP', 'bK', 'bQ', 'bR', 'bB', 'bN', 'bP'] as const
export type PieceCode = typeof PIECE_CODES[number]

export type AssetFile = { name: string; data: Uint8Array }
export type Result<T> = { ok: true; theme: T } | { ok: false; error: string }

const LOWER_CODES = PIECE_CODES.map(code => code.toLowerCase()) as string[]

const ALIASES: Record<string, PieceCode> = {
  whiteking: 'wK', whitequeen: 'wQ', whiterook: 'wR', whitebishop: 'wB', whiteknight: 'wN', whitepawn: 'wP',
  blackking: 'bK', blackqueen: 'bQ', blackrook: 'bR', blackbishop: 'bB', blackknight: 'bN', blackpawn: 'bP',
  kingw: 'wK', queenw: 'wQ', rookw: 'wR', bishopw: 'wB', knightw: 'wN', pawnw: 'wP',
  kingb: 'bK', queenb: 'bQ', rookb: 'bR', bishopb: 'bB', knightb: 'bN', pawnb: 'bP',
  wk: 'wK', wq: 'wQ', wr: 'wR', wb: 'wB', wn: 'wN', wp: 'wP',
  bk: 'bK', bq: 'bQ', br: 'bR', bb: 'bB', bn: 'bN', bp: 'bP',
}

export function newThemeId(): string {
  return globalThis.crypto?.randomUUID?.() ?? 'theme-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
}

export function decodeText(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes)
}

export function mimeFor(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  switch (ext) {
    case 'svg': return 'image/svg+xml'
    case 'png': return 'image/png'
    case 'jpg': case 'jpeg': return 'image/jpeg'
    case 'webp': return 'image/webp'
    default: return ''
  }
}

export function toBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  return btoa(binary)
}

export function dataUrl(bytes: Uint8Array, mime: string): string {
  return 'data:' + mime + ';base64,' + toBase64(bytes)
}

export function svgDataUrl(text: string): string {
  return dataUrl(new TextEncoder().encode(text), 'image/svg+xml')
}

// Определяет код фигуры по имени файла (без расширения), например wK.svg → 'wK'.
export function pieceCodeFor(filename: string): PieceCode | undefined {
  const base = filename.split('/').pop()?.split('\\').pop() ?? filename
  const key = base.replace(/\.[^.]+$/, '').toLowerCase().replace(/[_\-\s]/g, '')
  const index = LOWER_CODES.indexOf(key)
  if (index >= 0) return PIECE_CODES[index]
  return ALIASES[key]
}

// Возвращает исправление настроек, если выбранные пользовательские ресурсы повреждены.
export function repairAppearance(settings: Settings, themes: CustomTheme[]): Partial<Settings> {
  const patch: Partial<Settings> = {}
  const board = themes.find(theme => theme.id === settings.customBoard)
  if (settings.customBoard && (!board?.board || (!board.board.full && !(board.board.light && board.board.dark)))) {
    patch.customBoard = ''
  }
  const pieces = themes.find(theme => theme.id === settings.customPieces)
  if (settings.pieces === 'custom' && (!pieces?.pieces || missingCodes(pieces.pieces).length > 0)) {
    patch.pieces = 'classic'
    patch.customPieces = ''
  }
  return patch
}

export function missingCodes(pieces: Record<string, string>): PieceCode[] {
  return PIECE_CODES.filter(code => !pieces[code])
}

const SVG_FORBIDDEN = [
  /<\s*script/i, /<\s*foreignObject/i, /<\s*iframe/i, /<\s*embed/i, /<\s*object/i,
  /<\s*link/i, /<\s*base\b/i, /<\s*meta\b/i, /<\s*set\b/i, /<\s*animate\b/i,
  /on\w+\s*=/i, /javascript\s*:/i, /vbscript\s*:/i, /data\s*:\s*text\/html/i,
  /@import/i, /expression\s*\(/i, /<\s*!entity/i,
  /(?:xlink:)?href\s*=\s*["'](?:https?:|file:|\/\/)/i,
  /(?:xlink:)?href\s*=\s*["']\s*data\s*:/i,
  /src\s*=\s*["'](?:https?:|file:)/i,
  /url\s*\(\s*["']?(?:https?:|file:|data:)/i,
]

export function sanitizeSvg(text: string): { ok: boolean; reason?: string } {
  const trimmed = text.trim()
  if (!trimmed) return { ok: false, reason: 'Пустой SVG-файл' }
  if (!/<\s*svg[\s>]/i.test(trimmed)) return { ok: false, reason: 'Файл не является SVG' }
  for (const pattern of SVG_FORBIDDEN) {
    if (pattern.test(trimmed)) return { ok: false, reason: 'SVG содержит небезопасное содержимое' }
  }
  return { ok: true }
}

function readImage(data: Uint8Array, name: string): Result<string> {
  const mime = mimeFor(name)
  if (!mime) return { ok: false, error: 'Неподдерживаемый формат: ' + name }
  if (mime === 'image/svg+xml') {
    const text = decodeText(data)
    const check = sanitizeSvg(text)
    if (!check.ok) return { ok: false, error: check.reason + ' (' + name + ')' }
    return { ok: true, theme: svgDataUrl(text) }
  }
  return { ok: true, theme: dataUrl(data, mime) }
}

export function imageDataUrl(file: AssetFile): Result<string> {
  return readImage(file.data, file.name)
}

export function boardThemeFromFiles(files: AssetFile[], name: string): Result<CustomTheme> {
  if (!files.length || files.length > 2) return { ok: false, error: 'Выберите одно цельное изображение или две текстуры клеток' }
  const board: CustomTheme['board'] = {}
  if (files.length === 1) {
    const value = readImage(files[0].data, files[0].name)
    if (!value.ok) return value
    board.full = value.theme
  } else {
    const [a, b] = files
    const aLight = /light/i.test(a.name), aDark = /dark/i.test(a.name)
    const bLight = /light/i.test(b.name), bDark = /dark/i.test(b.name)
    let lightFile = aLight ? a : bLight ? b : a
    let darkFile = aDark ? a : bDark ? b : b
    if (aDark && bLight) { lightFile = b; darkFile = a }
    const light = readImage(lightFile.data, lightFile.name)
    if (!light.ok) return light
    const dark = readImage(darkFile.data, darkFile.name)
    if (!dark.ok) return dark
    board.light = light.theme
    board.dark = dark.theme
  }
  return { ok: true, theme: { id: newThemeId(), name, kind: 'board', createdAt: Date.now(), board, preview: board.full ?? board.light } }
}

// Собирает набор фигур из списка файлов. Возвращает ошибку при нехватке фигур,
// отдавая списки недостающих кодов и нераспознанных файлов для ручного сопоставления.
export function piecesFromFiles(files: AssetFile[], name: string):
  | { ok: true; theme: CustomTheme }
  | { ok: false; error: string; missing: PieceCode[]; unmatched: AssetFile[] } {
  const pieces: Record<string, string> = {}
  const unmatched: AssetFile[] = []
  for (const file of files) {
    const code = pieceCodeFor(file.name)
    if (!code) { unmatched.push(file); continue }
    const value = readImage(file.data, file.name)
    if (!value.ok) return { ok: false, error: value.error, missing: [], unmatched }
    pieces[code] = value.theme
  }
  const missing = missingCodes(pieces)
  if (missing.length || unmatched.length) return { ok: false, error: 'Требуется сопоставление фигур', missing, unmatched }
  return { ok: true, theme: { id: newThemeId(), name, kind: 'pieces', createdAt: Date.now(), pieces } }
}

export function piecesFromMapping(mapping: Record<PieceCode, string>, name: string): Result<CustomTheme> {
  const missing = missingCodes(mapping)
  if (missing.length) return { ok: false, error: 'Не хватает фигур: ' + missing.join(', ') }
  return { ok: true, theme: { id: newThemeId(), name, kind: 'pieces', createdAt: Date.now(), pieces: { ...mapping } } }
}

export type Manifest = {
  formatVersion?: number; name?: string; author?: string; version?: string;
  board?: { full?: string; light?: string; dark?: string };
  pieces?: { directory?: string; format?: string };
  preview?: string;
}

export function parseManifest(text: string): Manifest {
  const raw = JSON.parse(text) as Record<string, unknown>
  const board = raw.board as Record<string, unknown> | undefined
  const pieces = raw.pieces as Record<string, unknown> | undefined
  return {
    formatVersion: typeof raw.formatVersion === 'number' ? raw.formatVersion : undefined,
    name: typeof raw.name === 'string' ? raw.name : undefined,
    author: typeof raw.author === 'string' ? raw.author : undefined,
    version: typeof raw.version === 'string' ? raw.version : undefined,
    board: board ? {
      full: typeof board.full === 'string' ? board.full : undefined,
      light: typeof board.light === 'string' ? board.light : undefined,
      dark: typeof board.dark === 'string' ? board.dark : undefined,
    } : undefined,
    pieces: pieces ? {
      directory: typeof pieces.directory === 'string' ? pieces.directory : undefined,
      format: typeof pieces.format === 'string' ? pieces.format : undefined,
    } : undefined,
    preview: typeof raw.preview === 'string' ? raw.preview : undefined,
  }
}

function findEntry(entries: AssetFile[], path: string): AssetFile | undefined {
  const target = path.replace(/^\.?\//, '').replace(/\\/g, '/')
  return entries.find(entry => entry.name.replace(/\\/g, '/') === target)
    ?? entries.find(entry => entry.name.replace(/\\/g, '/').endsWith('/' + target))
}

function collectEntries(entries: AssetFile[], directory: string): AssetFile[] {
  const prefix = directory.replace(/\\/g, '/').replace(/\/$/, '') + '/'
  return entries.filter(entry => entry.name.replace(/\\/g, '/').startsWith(prefix))
}

export function buildChesspackTheme(entries: AssetFile[], fallbackName: string):
  | { ok: true; theme: CustomTheme }
  | { ok: false; error: string; missing: PieceCode[]; unmatched: AssetFile[] } {
  const manifestEntry = entries.find(entry => entry.name.replace(/\\/g, '/').endsWith('manifest.json'))
  let manifest: Manifest | undefined
  if (manifestEntry) {
    try { manifest = parseManifest(decodeText(manifestEntry.data)) }
    catch (error) { return { ok: false, error: 'Некорректный manifest.json: ' + String(error), missing: [], unmatched: [] } }
  }

  const board: CustomTheme['board'] = {}
  const boardRef = manifest?.board
  const boardCandidates = collectEntries(entries, 'board')
  const pickBoard = (key: 'full' | 'light' | 'dark') => {
    const ref = boardRef?.[key]
    const file = (ref && findEntry(entries, ref)) ?? boardCandidates.find(entry => entry.name.replace(/\\/g, '/').split('/').pop()!.toLowerCase().startsWith(key === 'full' ? 'board' : key))
    if (!file) return undefined
    const value = readImage(file.data, file.name)
    if (!value.ok) throw new Error(value.error)
    return value.theme
  }
  try {
    if (boardRef?.full || boardCandidates.some(e => /board\.(png|jpe?g|webp|svg)$/i.test(e.name))) {
      const full = pickBoard('full')
      if (full) board.full = full
    }
    const light = pickBoard('light')
    const dark = pickBoard('dark')
    if (light) board.light = light
    if (dark) board.dark = dark
  } catch (error) {
    return { ok: false, error: String(error), missing: [], unmatched: [] }
  }

  // Фигуры: по manifest.pieces.directory или сканированием всего архива.
  const piecesDir = manifest?.pieces?.directory?.replace(/\\/g, '/').replace(/\/$/, '')
  const piecesEntries = piecesDir ? collectEntries(entries, piecesDir)
    : entries.filter(entry => pieceCodeFor(entry.name.replace(/\\/g, '/').split('/').pop()!))
  const pieces: Record<string, string> = {}
  const unmatched: AssetFile[] = []
  for (const entry of piecesEntries) {
    const code = pieceCodeFor(entry.name.replace(/\\/g, '/').split('/').pop()!)
    if (!code) { unmatched.push(entry); continue }
    const value = readImage(entry.data, entry.name)
    if (!value.ok) return { ok: false, error: value.error, missing: [], unmatched }
    pieces[code] = value.theme
  }
  const missing = missingCodes(pieces)

  const previewRef = manifest?.preview
  const previewEntry = (previewRef && findEntry(entries, previewRef)) ?? entries.find(entry => /preview\.(png|jpe?g|webp|svg)$/i.test(entry.name))
  const preview = previewEntry && readImage(previewEntry.data, previewEntry.name).ok
    ? (readImage(previewEntry.data, previewEntry.name) as { ok: true; theme: string }).theme
    : undefined

  const hasBoard = Boolean(board.full || board.light || board.dark)
  const hasPieces = !missing.length && Object.keys(pieces).length > 0
  if (!hasBoard && !hasPieces) return { ok: false, error: 'Пакет не содержит ни доски, ни полного набора фигур', missing, unmatched }
  if (hasBoard && hasPieces && missing.length) return { ok: false, error: 'Не хватает фигур: ' + missing.join(', '), missing, unmatched }

  const kind: CustomTheme['kind'] = hasBoard && hasPieces ? 'full' : hasBoard ? 'board' : 'pieces'
  return {
    ok: true,
    theme: {
      id: newThemeId(), name: manifest?.name ?? fallbackName, kind, createdAt: Date.now(),
      author: manifest?.author, version: manifest?.version,
      board: hasBoard ? board : undefined,
      pieces: hasPieces ? pieces : undefined,
      preview,
    },
  }
}

export function dataUrlToBytes(url: string): { bytes: Uint8Array; mime: string } {
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/.exec(url)
  if (!match) throw new Error('Некорректный data URL')
  const binary = atob(match[2])
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return { bytes, mime: match[1] }
}

export function extForMime(mime: string): string {
  if (mime.includes('svg')) return 'svg'
  if (mime.includes('png')) return 'png'
  if (mime.includes('webp')) return 'webp'
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'jpg'
  return 'png'
}

function urlExt(url?: string, fallback = 'png'): string {
  return url?.startsWith('data:image/') ? extForMime(dataUrlToBytes(url).mime) : fallback
}

// Возвращает файлы пакета оформления (.chesspack): manifest, доску, фигуры и превью.
export function exportThemeFiles(theme: CustomTheme): { name: string; data: Uint8Array }[] {
  const files: { name: string; data: Uint8Array }[] = []
  const boardExt = urlExt(theme.board?.full ?? theme.board?.light ?? theme.board?.dark)
  const pieceExt = theme.pieces ? urlExt(Object.values(theme.pieces)[0], 'svg') : 'svg'
  const manifest: Record<string, unknown> = {
    formatVersion: 1,
    name: theme.name,
    author: theme.author ?? '',
    version: theme.version ?? '1.0',
  }
  if (theme.board?.full) {
    manifest.board = { full: 'board/full.' + boardExt }
    files.push({ name: 'board/full.' + boardExt, data: dataUrlToBytes(theme.board.full).bytes })
  } else if (theme.board?.light || theme.board?.dark) {
    manifest.board = { light: 'board/light.' + boardExt, dark: 'board/dark.' + boardExt }
    if (theme.board.light) files.push({ name: 'board/light.' + boardExt, data: dataUrlToBytes(theme.board.light).bytes })
    if (theme.board.dark) files.push({ name: 'board/dark.' + boardExt, data: dataUrlToBytes(theme.board.dark).bytes })
  }
  if (theme.pieces) {
    manifest.pieces = { directory: 'pieces/', format: pieceExt === 'svg' ? 'svg' : pieceExt }
    for (const [code, url] of Object.entries(theme.pieces)) {
      files.push({ name: 'pieces/' + code + '.' + pieceExt, data: dataUrlToBytes(url).bytes })
    }
  }
  if (theme.preview) {
    const previewExt = urlExt(theme.preview)
    manifest.preview = 'preview.' + previewExt
    files.push({ name: 'preview.' + previewExt, data: dataUrlToBytes(theme.preview).bytes })
  }
  files.push({ name: 'manifest.json', data: new TextEncoder().encode(JSON.stringify(manifest, null, 2)) })
  return files
}

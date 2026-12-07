// Минимальная реализация ZIP без внешних зависимостей: чтение (store/deflate) и запись (store).
// Защита от Zip Slip, ограничение размера и количества файлов.

export type ZipEntry = { name: string; data: Uint8Array }

const MAX_ENTRIES = 256
const MAX_TOTAL = 32 * 1024 * 1024
const MAX_ENTRY = 8 * 1024 * 1024
const decoder = new TextDecoder('utf-8')
const encoder = new TextEncoder()

function u16(view: DataView, offset: number) { return view.getUint16(offset, true) }
function u32(view: DataView, offset: number) { return view.getUint32(offset, true) }

export function safeZipName(name: string): string {
  const normalized = name.replace(/\\/g, '/')
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) throw new Error('Недопустимый абсолютный путь в архиве')
  const parts = normalized.split('/').filter(Boolean)
  if (!parts.length || parts.some(part => part === '..')) throw new Error('Недопустимый путь в архиве')
  return parts.join('/')
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > MAX_ENTRY) { await reader.cancel(); throw new Error('Файл в архиве слишком велик') }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.length }
  return out
}

async function extractEntry(buffer: ArrayBuffer, offset: number, method: number, compSize: number, uncompSize: number): Promise<Uint8Array> {
  const view = new DataView(buffer)
  if (u32(view, offset) !== 0x04034b50) throw new Error('Повреждённый локальный заголовок ZIP')
  const nameLen = u16(view, offset + 26)
  const extraLen = u16(view, offset + 28)
  const start = offset + 30 + nameLen + extraLen
  const raw = new Uint8Array(buffer.slice(start, start + compSize))
  if (method === 0) return raw
  if (method === 8) {
    const out = await inflateRaw(raw)
    if (out.length !== uncompSize) throw new Error('Несоответствие размера файла в архиве')
    return out
  }
  throw new Error('Неподдерживаемый метод сжатия ZIP')
}

export async function readZip(buffer: ArrayBuffer): Promise<ZipEntry[]> {
  const view = new DataView(buffer)
  const size = buffer.byteLength
  let eocd = -1
  const floor = Math.max(0, size - 65557)
  for (let i = size - 22; i >= floor; i--) {
    if (u32(view, i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('Не найден конец ZIP-архива')
  const count = u16(view, eocd + 10)
  if (count > MAX_ENTRIES) throw new Error('Слишком много файлов в архиве')
  const cdOffset = u32(view, eocd + 16)
  const entries: ZipEntry[] = []
  let cursor = cdOffset
  let total = 0
  for (let i = 0; i < count; i++) {
    if (u32(view, cursor) !== 0x02014b50) throw new Error('Повреждённый центральный каталог ZIP')
    const method = u16(view, cursor + 10)
    const compSize = u32(view, cursor + 20)
    const uncompSize = u32(view, cursor + 24)
    const nameLen = u16(view, cursor + 28)
    const extraLen = u16(view, cursor + 30)
    const commentLen = u16(view, cursor + 32)
    const localOffset = u32(view, cursor + 42)
    const rawName = decoder.decode(new Uint8Array(buffer.slice(cursor + 46, cursor + 46 + nameLen)))
    if (!rawName.endsWith('/')) {
      if (compSize > MAX_ENTRY || uncompSize > MAX_ENTRY) throw new Error('Файл в архиве слишком велик: ' + rawName)
      total += uncompSize
      if (total > MAX_TOTAL) throw new Error('Архив превышает допустимый размер')
      const data = await extractEntry(buffer, localOffset, method, compSize, uncompSize)
      entries.push({ name: safeZipName(rawName), data })
    }
    cursor += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i]
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  return (crc ^ 0xffffffff) >>> 0
}

function localHeader(name: Uint8Array, compSize: number, uncompSize: number, crc: number, method: number): Uint8Array {
  const header = new Uint8Array(30 + name.length)
  const view = new DataView(header.buffer)
  view.setUint32(0, 0x04034b50, true)
  view.setUint16(4, 20, true)
  view.setUint16(6, 0, true)
  view.setUint16(8, method, true)
  view.setUint32(10, 0, true)
  view.setUint32(14, crc, true)
  view.setUint32(18, compSize, true)
  view.setUint32(22, uncompSize, true)
  view.setUint16(26, name.length, true)
  view.setUint16(28, 0, true)
  header.set(name, 30)
  return header
}

function centralEntry(name: Uint8Array, crc: number, compSize: number, uncompSize: number, method: number, offset: number): Uint8Array {
  const record = new Uint8Array(46 + name.length)
  const view = new DataView(record.buffer)
  view.setUint32(0, 0x02014b50, true)
  view.setUint16(4, 20, true)
  view.setUint16(6, 20, true)
  view.setUint16(8, 0, true)
  view.setUint16(10, method, true)
  view.setUint32(12, 0, true)
  view.setUint32(16, crc, true)
  view.setUint32(20, compSize, true)
  view.setUint32(24, uncompSize, true)
  view.setUint16(28, name.length, true)
  view.setUint32(42, offset, true)
  record.set(name, 46)
  return record
}

// Записывает ZIP без сжатия (store) — файлы оформления уже компактны.
export function writeZip(entries: { name: string; data: Uint8Array | string }[]): Blob {
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const entry of entries) {
    const name = encoder.encode(entry.name.replace(/\\/g, '/'))
    const data = typeof entry.data === 'string' ? encoder.encode(entry.data) : entry.data
    const crc = crc32(data)
    const header = localHeader(name, data.length, data.length, crc, 0)
    parts.push(header, data)
    central.push(centralEntry(name, crc, data.length, data.length, 0, offset))
    offset += header.length + data.length
  }
  const centralSize = central.reduce((sum, record) => sum + record.length, 0)
  const eocd = new Uint8Array(22)
  const view = new DataView(eocd.buffer)
  view.setUint32(0, 0x06054b50, true)
  view.setUint16(8, central.length, true)
  view.setUint16(10, central.length, true)
  view.setUint32(12, centralSize, true)
  view.setUint32(16, offset, true)
  return new Blob([...parts, ...central, eocd] as BlobPart[], { type: 'application/zip' })
}

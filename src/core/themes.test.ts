import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { readZip, writeZip, crc32 } from './zip'
import {
  PIECE_CODES, boardThemeFromFiles, buildChesspackTheme, dataUrlToBytes, exportThemeFiles,
  piecesFromFiles, piecesFromMapping, pieceCodeFor, repairAppearance, sanitizeSvg, svgDataUrl, type AssetFile,
} from './themes'
import type { CustomTheme } from './types'
import { defaults } from './store'

const svg = (color: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 45 45"><rect width="45" height="45" fill="${color}"/></svg>`
const bytes = (text: string) => new TextEncoder().encode(text)

describe('piece name mapping', () => {
  it('recognises standard names and common aliases', () => {
    expect(pieceCodeFor('wK.svg')).toBe('wK')
    expect(pieceCodeFor('bP.png')).toBe('bP')
    expect(pieceCodeFor('WhiteKing.svg')).toBe('wK')
    expect(pieceCodeFor('black_queen.svg')).toBe('bQ')
    expect(pieceCodeFor('white-rook.svg')).toBe('wR')
    expect(pieceCodeFor('wn.png')).toBe('wN')
    expect(pieceCodeFor('king_b.svg')).toBe('bK')
    expect(pieceCodeFor('random.svg')).toBeUndefined()
  })
})

describe('svg sanitisation', () => {
  it('accepts clean svg and rejects dangerous content', () => {
    expect(sanitizeSvg(svg('#fff')).ok).toBe(true)
    expect(sanitizeSvg(svg('#fff') + '<script>alert(1)</script>').ok).toBe(false)
    expect(sanitizeSvg('<svg onload="x()"/>').ok).toBe(false)
    expect(sanitizeSvg('<svg><image href="https://evil/x"/></svg>').ok).toBe(false)
    expect(sanitizeSvg('<svg><a xlink:href="javascript:alert(1)"/></svg>').ok).toBe(false)
    expect(sanitizeSvg('<svg><foreignObject/></svg>').ok).toBe(false)
    expect(sanitizeSvg('not an svg').ok).toBe(false)
    expect(sanitizeSvg('<svg><path fill="url(#gradient)"/></svg>').ok).toBe(true)
  })
})

describe('board import', () => {
  it('builds a board theme from light and dark textures', () => {
    const result = boardThemeFromFiles([
      { name: 'light.png', data: bytes('x') },
      { name: 'dark.png', data: bytes('y') },
    ], 'Моя доска')
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.theme.kind).toBe('board')
      expect(result.theme.board?.light).toMatch(/^data:image\/png;base64,/)
      expect(result.theme.board?.dark).toMatch(/^data:image\/png;base64,/)
    }
  })

  it('accepts a single full board image', () => {
    const result = boardThemeFromFiles([{ name: 'board.png', data: bytes('x') }], 'Full')
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.theme.board?.full).toBeTruthy()
  })

  it('orders two generic files as light then dark', () => {
    const result = boardThemeFromFiles([
      { name: 'light.png', data: bytes('a') },
      { name: 'dark.png', data: bytes('b') },
    ], 'Board')
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.theme.board?.light).toMatch(/^data:image\/png/)
      expect(result.theme.board?.dark).toMatch(/^data:image\/png/)
    }
  })
})

describe('pieces import', () => {
  const allFiles = (): AssetFile[] => PIECE_CODES.map(code => ({ name: code + '.svg', data: bytes(svg('#000')) }))

  it('builds a piece set from 12 standard files', () => {
    const result = piecesFromFiles(allFiles(), 'Набор')
    expect(result.ok).toBe(true)
    if (result.ok) expect(Object.keys(result.theme.pieces!)).toHaveLength(12)
  })

  it('reports missing and unmatched files for manual mapping', () => {
    const files = allFiles().slice(0, 10)
    files.push({ name: 'mystery.png', data: bytes('x') })
    const result = piecesFromFiles(files, 'Набор')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.missing).toHaveLength(2)
      expect(result.unmatched.map(file => file.name)).toEqual(['mystery.png'])
    }
  })

  it('validates a manual mapping', () => {
    const mapping = Object.fromEntries(PIECE_CODES.map(code => [code, svgDataUrl(svg('#111'))])) as Record<string, string>
    const result = piecesFromMapping(mapping, 'Ручной')
    expect(result.ok).toBe(true)
  })
})

describe('chesspack build', () => {
  const packEntries = (): AssetFile[] => {
    const manifest = {
      formatVersion: 1, name: 'Pack', author: 'me', version: '1.0',
      board: { light: 'board/light.png', dark: 'board/dark.png' },
      pieces: { directory: 'pieces/', format: 'svg' }, preview: 'preview.png',
    }
    return [
      { name: 'manifest.json', data: bytes(JSON.stringify(manifest)) },
      { name: 'board/light.png', data: bytes('light') },
      { name: 'board/dark.png', data: bytes('dark') },
      ...PIECE_CODES.map(code => ({ name: 'pieces/' + code + '.svg', data: bytes(svg('#222')) })),
      { name: 'preview.png', data: bytes('prev') },
    ]
  }

  it('builds a full theme from a manifest pack', () => {
    const result = buildChesspackTheme(packEntries(), 'fallback')
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.theme.kind).toBe('full')
      expect(result.theme.name).toBe('Pack')
      expect(result.theme.author).toBe('me')
      expect(Object.keys(result.theme.pieces!)).toHaveLength(12)
      expect(result.theme.board?.light).toMatch(/^data:image\/png/)
    }
  })

  it('allows board-only and pieces-only packs', () => {
    const boardOnly = buildChesspackTheme([
      { name: 'manifest.json', data: bytes(JSON.stringify({ formatVersion: 1, name: 'B', board: { full: 'board.png' } })) },
      { name: 'board.png', data: bytes('b') },
    ], 'f')
    expect(boardOnly.ok && boardOnly.theme.kind).toBe('board')
    const piecesOnly = buildChesspackTheme(
      PIECE_CODES.map(code => ({ name: code + '.svg', data: bytes(svg('#333')) })), 'f')
    expect(piecesOnly.ok && piecesOnly.theme.kind).toBe('pieces')
  })
})

describe('zip read/write', () => {
  it('round-trips stored entries', async () => {
    const blob = writeZip([{ name: 'a/b.svg', data: 'hello' }, { name: 'c.txt', data: bytes('world') }])
    const entries = await readZip(await blob.arrayBuffer())
    expect(entries.map(entry => entry.name)).toEqual(['a/b.svg', 'c.txt'])
    expect(new TextDecoder().decode(entries[1].data)).toBe('world')
  })

  it('rejects zip-slip paths', async () => {
    const blob = writeZip([{ name: '../evil.txt', data: 'x' }])
    await expect(readZip(await blob.arrayBuffer())).rejects.toThrow('Недопустимый путь')
  })

  it('rejects too many files', async () => {
    const many = Array.from({ length: 257 }, (_, i) => ({ name: 'f' + i + '.txt', data: 'x' }))
    const blob = writeZip(many)
    await expect(readZip(await blob.arrayBuffer())).rejects.toThrow('Слишком много файлов')
  })

  it('computes a stable crc32', () => {
    expect(crc32(new TextEncoder().encode('hello'))).toBe(0x3610a686)
  })
})

describe('damaged resources', () => {
  it('restores standard appearance when selected resources are broken', () => {
    const good: CustomTheme = { id: 'ok', name: 'Ok', kind: 'full', createdAt: 0,
      board: { light: 'x', dark: 'y' }, pieces: Object.fromEntries(PIECE_CODES.map(code => [code, svgDataUrl(svg('#fff'))])) }
    const broken: CustomTheme = { id: 'bad', name: 'Bad', kind: 'pieces', createdAt: 0, pieces: { wK: 'x' } }
    const themes = [good, broken]
    const repaired = repairAppearance({ ...defaults, customBoard: 'missing', pieces: 'custom', customPieces: 'bad' }, themes)
    expect(repaired).toEqual({ customBoard: '', pieces: 'classic', customPieces: '' })
    expect(repairAppearance({ ...defaults, customBoard: 'ok', pieces: 'custom', customPieces: 'ok' }, themes)).toEqual({})
  })
})

describe('export round-trip', () => {
  it('parses the bundled sample chesspack', async () => {
    const path = new URL('../../public/data/Пример-оформления.chesspack', import.meta.url)
    const file = readFileSync(path)
    const buffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer
    const entries = await readZip(buffer)
    expect(entries).toHaveLength(16)
    const result = buildChesspackTheme(entries, 'fallback')
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.theme.kind).toBe('full')
      expect(result.theme.name).toBe('Пример оформления')
      expect(Object.keys(result.theme.pieces!)).toHaveLength(12)
      expect(result.theme.board?.light).toMatch(/^data:image\/svg\+xml/)
    }
  })

  it('exports a theme and re-imports it', async () => {
    const theme: CustomTheme = {
      id: 't1', name: 'Roundtrip', kind: 'full', createdAt: 0,
      board: { light: 'data:image/png;base64,AA==', dark: 'data:image/png;base64,AA==' },
      pieces: Object.fromEntries(PIECE_CODES.map(code => [code, svgDataUrl(svg('#444'))])),
      preview: 'data:image/png;base64,AA==',
    }
    const files = exportThemeFiles(theme)
    expect(files.some(file => file.name === 'manifest.json')).toBe(true)
    const blob = writeZip(files)
    const entries = await readZip(await blob.arrayBuffer())
    const rebuilt = buildChesspackTheme(entries, 'fallback')
    expect(rebuilt.ok).toBe(true)
    if (rebuilt.ok) {
      expect(rebuilt.theme.name).toBe('Roundtrip')
      expect(Object.keys(rebuilt.theme.pieces!)).toHaveLength(12)
    }
  })

  it('decodes data urls', () => {
    const { bytes, mime } = dataUrlToBytes(svgDataUrl(svg('#fff')))
    expect(mime).toBe('image/svg+xml')
    expect(new TextDecoder().decode(bytes)).toContain('<svg')
  })
})

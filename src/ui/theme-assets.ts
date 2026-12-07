import type { CustomTheme } from '../core/types'

// Растровая оптимизация импортированных изображений: уменьшение размера и перекодирование
// в WebP (с прозрачностью), чтобы тема укладывалась в лимит записи SQLite (4 МБ).

const BOARD_MAX = 1024
const PIECE_MAX = 256
const PREVIEW_MAX = 320
const MAX_TOTAL_CHARS = 3_600_000

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Не удалось прочитать изображение'))
    image.src = url
  })
}

async function canvasToDataUrl(canvas: HTMLCanvasElement): Promise<string> {
  const encode = (type: string) => new Promise<string | null>(resolve => {
    canvas.toBlob(blob => {
      if (!blob) return resolve(null)
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => resolve(null)
      reader.readAsDataURL(blob)
    }, type, 0.85)
  })
  return (await encode('image/webp')) ?? (await encode('image/png')) ?? Promise.reject(new Error('Не удалось обработать изображение'))
}

async function optimizeImage(url: string, max: number): Promise<string> {
  if (url.startsWith('data:image/svg+xml')) return url
  const image = await loadImage(url)
  const { naturalWidth: width, naturalHeight: height } = image
  const scale = Math.min(1, max / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Не удалось обработать изображение')
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvasToDataUrl(canvas)
}

export async function optimizeTheme(theme: CustomTheme): Promise<CustomTheme> {
  const board = theme.board ? {
    full: theme.board.full ? await optimizeImage(theme.board.full, BOARD_MAX) : undefined,
    light: theme.board.light ? await optimizeImage(theme.board.light, BOARD_MAX) : undefined,
    dark: theme.board.dark ? await optimizeImage(theme.board.dark, BOARD_MAX) : undefined,
  } : undefined
  let pieces: Record<string, string> | undefined
  if (theme.pieces) {
    pieces = {}
    for (const [code, url] of Object.entries(theme.pieces)) pieces[code] = await optimizeImage(url, PIECE_MAX)
  }
  const preview = theme.preview && !theme.preview.startsWith('data:image/svg+xml')
    ? await optimizeImage(theme.preview, PREVIEW_MAX) : theme.preview
  const result: CustomTheme = { ...theme, board, pieces, preview }
  const total = JSON.stringify(result).length
  if (total > MAX_TOTAL_CHARS) throw new Error('Оформление превышает допустимый размер (до 3,5 МБ)')
  return result
}

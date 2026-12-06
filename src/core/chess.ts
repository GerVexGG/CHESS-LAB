import { Chess, DEFAULT_POSITION, type Color, type Move, type Square } from 'chess.js'

export const START = DEFAULT_POSITION
export const opposite = (side: Color): Color => side === 'w' ? 'b' : 'w'
export const sideName = (side: Color) => side === 'w' ? 'Белые' : 'Чёрные'
export const square = (name: string) => name as Square
export const fenKey = (fen: string) => fen.split(' ').slice(0, 4).join(' ')
export const values = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }

export function play(board: Chess, uci: string): Move | undefined {
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return
  try {
    return board.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })
  } catch {
    return
  }
}

export function replay(fen: string, moves: string[] = []): Chess {
  const board = new Chess(fen)
  for (const uci of moves) {
    if (!play(board, uci)) throw new Error('Недопустимый ход: ' + uci)
  }
  return board
}

export function variation(fen: string, moves: string[]) {
  const board = new Chess(fen)
  const san: string[] = []
  for (const uci of moves) {
    const move = play(board, uci)
    if (!move) break
    san.push(move.san)
  }
  return san
}

export function validatePosition(fen: string) {
  const fields = fen.trim().split(/\s+/)
  if (fields.length !== 6) throw new Error('FEN должен содержать шесть полей.')
  if (!/^\d+$/.test(fields[4]) || !/^[1-9]\d*$/.test(fields[5]) ||
    Number(fields[4]) > 9999 || Number(fields[5]) > 9999) {
    throw new Error('Проверьте числовые поля FEN: счётчик полуходов и номер хода.')
  }
  let board: Chess
  try {
    board = new Chess(fields.join(' '))
  } catch (error) {
    const message = String(error)
    if (message.includes('king')) throw new Error('На доске должен быть ровно один король каждого цвета.')
    if (message.includes('pawns')) throw new Error('Пешки не могут стоять на первой или восьмой горизонтали.')
    if (message.includes('en-passant')) throw new Error('Проверьте поле взятия на проходе.')
    if (message.includes('castling')) throw new Error('Проверьте поле прав рокировки.')
    throw new Error('Некорректный FEN. Проверьте ряды доски, фигуры и сторону хода.')
  }
  const kings = board.findPiece({ type: 'k', color: opposite(board.turn()) })
  if (board.isAttacked(kings[0], board.turn())) throw new Error('Король стороны, которая только что ходила, под шахом.')
  const squares = board.board().flat().filter(piece => piece !== null)
  for (const color of ['w', 'b'] as const) {
    const army = squares.filter(piece => piece.color === color)
    if (army.length > 16 || army.filter(piece => piece.type === 'p').length > 8) {
      throw new Error('Слишком много фигур или пешек одного цвета.')
    }
  }
  const [, active, rights, ep] = fields
  for (const [right, king, rook, color] of [
    ['K', 'e1', 'h1', 'w'], ['Q', 'e1', 'a1', 'w'], ['k', 'e8', 'h8', 'b'], ['q', 'e8', 'a8', 'b'],
  ]) {
    if (rights?.includes(right) && (
      board.get(square(king))?.type !== 'k' || board.get(square(king))?.color !== color ||
      board.get(square(rook))?.type !== 'r' || board.get(square(rook))?.color !== color
    )) throw new Error('Указано право рокировки без короля или ладьи на исходном поле.')
  }
  if (ep && ep !== '-') {
    const pawn = board.get(square(ep[0] + (active === 'w' ? '5' : '4')))
    const origin = ep[0] + (active === 'w' ? '7' : '2')
    if (board.get(square(ep)) || board.get(square(origin)) ||
      pawn?.type !== 'p' || pawn.color !== opposite(board.turn())) {
      throw new Error('Поле взятия на проходе не соответствует двойному ходу пешки.')
    }
  }
  return board
}

export function claimReason(board: Chess) {
  if (board.isThreefoldRepetition()) return 'Троекратное повторение'
  if (board.isDrawByFiftyMoves()) return 'Правило 50 ходов'
  return ''
}

export function intendedDraws(board: Chess) {
  const history = board.history({ verbose: true })
  if (history.length < 7 && Number(board.fen().split(' ')[4]) < 99) return []
  const seen = new Map<string, number>()
  for (const fen of [...history.map(move => move.before), board.fen()]) {
    const key = fenKey(fen)
    seen.set(key, (seen.get(key) ?? 0) + 1)
  }
  if (Number(board.fen().split(' ')[4]) < 99 && ![...seen.values()].some(count => count >= 2)) return []
  return board.moves({ verbose: true }).flatMap(move => {
    const repeat = (seen.get(fenKey(move.after)) ?? 0) >= 2
    const fifty = Number(move.after.split(' ')[4]) >= 100
    if ((!repeat && !fifty) || move.san.endsWith('#')) return []
    return [{ move, reason: repeat ? 'Троекратное повторение' : 'Правило 50 ходов' }]
  })
}

export function automaticOutcome(board: Chess): { winner?: Color; reason: string } | undefined {
  if (board.isCheckmate()) return { winner: opposite(board.turn()), reason: 'Мат' }
  if (board.isStalemate()) return { reason: 'Пат' }
  if (board.isInsufficientMaterial()) return { reason: 'Недостаточно материала' }
  if (Number(board.fen().split(' ')[4]) >= 150) return { reason: 'Правило 75 ходов' }
  if (board.isThreefoldRepetition()) {
    const current = fenKey(board.fen())
    const repeats = 1 + board.history({ verbose: true }).filter(m => fenKey(m.before) === current).length
    if (repeats >= 5) return { reason: 'Пятикратное повторение' }
  }
}

export function canMateOnFlag(board: Chess, color: Color) {
  const pieces = board.board().flat().filter(p => p !== null).filter(p => p.type !== 'k')
  const army = pieces.filter(p => p.color === color)
  if (!army.length || board.isInsufficientMaterial()) return false
  if (army.length === 1 && army[0].type === 'n') return pieces.length > 1 && pieces.some(p => p.color !== color && p.type !== 'q')
  if (army.every(p => p.type === 'b')) {
    const shades = new Set(army.map(p => board.squareColor(p.square)))
    if (shades.size === 1) return pieces.some(p => p.color !== color &&
      (p.type === 'p' || p.type === 'n' || (p.type === 'b' && !shades.has(board.squareColor(p.square)))))
  }
  return true
}

export function uciToObject(uci: string) {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }
}

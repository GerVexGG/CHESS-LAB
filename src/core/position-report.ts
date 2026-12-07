import { Chess, type Color, type Move, type Square } from 'chess.js'
import { opposite, play, values } from './chess'
import { score } from './engine'
import type { EngineLine } from './types'

const center = ['d4', 'e4', 'd5', 'e5'] as const
const files = 'abcdefgh'
const pieceName = { p: 'пешка', n: 'конь', b: 'слон', r: 'ладья', q: 'ферзь', k: 'король' }
const directions = [-1, 0, 1]

export function inspectPosition(board: Chess) {
  const pieces = board.board().flat().filter(row => row !== null)
  const phase = pieces.filter(piece => !['p', 'k'].includes(piece.type)).length <= 6 ? 'Эндшпиль' :
    Number(board.fen().split(' ')[5]) <= 12 && pieces.length >= 24 ? 'Дебют' : 'Миттельшпиль'
  const armies = (['w', 'b'] as const).map(side => {
    const own = pieces.filter(piece => piece.color === side)
    const enemy = opposite(side)
    const king = own.find(piece => piece.type === 'k')?.square ?? 'a1'
    const ring = directions.flatMap(dx => directions.flatMap(dy => {
      const file = files[files.indexOf(king[0]) + dx]
      const rank = Number(king[1]) + dy
      return file && rank > 0 && rank < 9 && (dx || dy) ? [(file + rank) as Square] : []
    }))
    const pawns = own.filter(piece => piece.type === 'p')
    const hostilePawns = pieces.filter(piece => piece.type === 'p' && piece.color === enemy)
    const distance = (a: Square, b: Square) => Math.abs(files.indexOf(a[0]) - files.indexOf(b[0]))
    const neighboring = (a: Square, b: Square) => distance(a, b) === 1
    const passed = pawns.filter(pawn => !hostilePawns.some(other => distance(other.square, pawn.square) <= 1 &&
      (Number(other.square[1]) - Number(pawn.square[1])) * (side === 'w' ? 1 : -1) > 0))
    const undefended = own.filter(piece => piece.type !== 'k' && !board.isAttacked(piece.square, side))
    const attacked = own.filter(piece => piece.type !== 'k' && board.isAttacked(piece.square, enemy))
    const hanging = attacked.filter(piece => undefended.some(row => piece.square === row.square))
    const centerControl = center.filter(square => board.isAttacked(square, side) || board.get(square)?.color === side)
    const backRank = side === 'w' ? '1' : '8'
    const active = own.filter(piece => ['n', 'b', 'r', 'q'].includes(piece.type) && piece.square[1] !== backRank)
    return {
      side, material: own.reduce((sum, piece) => sum + values[piece.type], 0),
      king, pressure: ring.filter(square => board.isAttacked(square, enemy)), shelter: pawns.filter(piece => ring.includes(piece.square)).length,
      centerControl, active, attacked, undefended, hanging, passed,
      isolated: pawns.filter(pawn => !pawns.some(other => neighboring(pawn.square, other.square))),
      doubledFiles: [...files].filter(file => pawns.filter(pawn => pawn.square[0] === file).length > 1),
    }
  })
  return { phase, white: armies[0], black: armies[1], material: armies[0].material - armies[1].material }
}

export function moveReasons(board: Chess, uci: string) {
  const child = new Chess(board.fen())
  const move = play(child, uci)
  if (!move) return
  const side = move.color
  const old = inspectPosition(board)
  const next = inspectPosition(child)
  const before = side === 'w' ? old.white : old.black
  const after = side === 'w' ? next.white : next.black
  const centerGained = after.centerControl.filter(square => !before.centerControl.includes(square))
  const lines: string[] = []
  if (move.isKingsideCastle() || move.isQueensideCastle()) lines.push('Рокировка перемещает короля на ' + move.to + ' и вводит ладью ближе к центру.')
  else if ((move.piece === 'n' || move.piece === 'b') && move.from[1] === (side === 'w' ? '1' : '8') && move.to[1] !== move.from[1]) {
    lines.push('Ход развивает фигуру: ' + pieceName[move.piece] + ' уходит с первой линии на ' + move.to + '.')
  }
  if (move.captured) lines.push('Ход берёт фигуру: ' + pieceName[move.captured] + ' на ' + move.to + '.')
  if (child.inCheck()) lines.push(child.isCheckmate() ? 'Ход ставит мат.' : 'Ход даёт шах. Соперник обязан защитить короля.')
  if (centerGained.length) lines.push('Появляется контроль над полями ' + centerGained.join(', ') + '.')
  if (after.pressure.length < before.pressure.length) lines.push('Вокруг своего короля становится меньше атакованных клеток.')
  const resolved = before.hanging.filter(piece => !after.hanging.some(row => row.square === (piece.square === move.from ? move.to : piece.square)))
  if (resolved.length) lines.push('Снимает непосредственную угрозу на ' + resolved.map(piece => piece.square).join(', ') + '.')
  const opponent = side === 'w' ? next.black : next.white
  const previousOpponent = side === 'w' ? old.black : old.white
  const threats = opponent.hanging.filter(piece => !previousOpponent.hanging.some(row => row.square === piece.square))
  if (threats.length) lines.push('Оставляет под ударом без защиты: ' + threats.map(piece => pieceName[piece.type] + ' ' + piece.square).join(', ') + '.')
  if (!lines.length) lines.push('Ход ставит ' + pieceName[move.piece] + ' на ' + move.to + '. Его ценность лучше проверять по ответу соперника.')
  return { child, move, lines, centerGained, threats, after }
}

export function positionAlternatives(board: Chess, lines: EngineLine[]) {
  const best = lines[0]
  if (!best) return []
  const candidates = lines.slice(1).flatMap(line => {
    const detail = moveReasons(board, line.pv[0])
    return detail && line.depth === best.depth && line.mate === null && best.mate === null ?
      [{ line, detail, loss: Math.max(0, score(best) - score(line)) }] : []
  })
  const used = new Set([best.pv[0]])
  const output = [{ label: 'Лучший ход', line: best }]
  const add = (label: string, criteria: (entry: typeof candidates[number]) => boolean) => {
    const entry = candidates.find(row => !used.has(row.line.pv[0]) && criteria(row))
    if (!entry) return
    used.add(entry.line.pv[0]); output.push({ label, line: entry.line })
  }
  add('Безопасное продолжение', row => row.loss <= 40 && row.detail.after.hanging.length === 0)
  add('Активное продолжение', row => row.loss <= 80 && Boolean(row.detail.move.captured || row.detail.child.inCheck() || row.detail.threats.length))
  add('Позиционное продолжение', row => row.loss <= 65 && row.detail.centerGained.length > 0 && !row.detail.child.inCheck())
  return output
}

export function moveShort(move: Move) {
  return move.san + ' · ' + move.from + ' → ' + move.to
}

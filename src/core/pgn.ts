import { Chess } from 'chess.js'
import { START, automaticOutcome, validatePosition } from './chess'
import { defaultConfig, newGame } from './game'
import type { AnalysisBranch, Clock, Game, PgnNote, Ply } from './types'

const tokens = /\s+|\{[^}]*\}|;[^\r\n]*|%[^\r\n]*|\[\s*\w+\s+"(?:\\.|[^"\\])*"\s*\]|\d+\.{1,3}|1\/2-1\/2|1-0|0-1|\*|\$\d+|[!?]+|[()]|[^\s{}[\]();%!?$*]+/y
const resultPattern = /^(1-0|0-1|1\/2-1\/2|\*)$/

function clockTag(comment: string) {
  const match = comment.match(/\[%clk\s+(\d+:\d{2}(?::\d{2})?(?:\.\d+)?)\]/i)
  if (!match) return
  return { raw: match[1], ms: match[1].split(':').reduce((seconds, part) => seconds * 60 + Number(part), 0) * 1000 }
}

type Line = { id: string; board: Chess; moves: string[]; parent?: string; at: number; before?: string }

export function parsePgn(source: string): Game[] {
  const text = source.replace(/^\ufeff/, '')
  if (!text.trim()) throw new Error('Файл PGN пуст.')
  if (text.length > 32_000_000) throw new Error('Размер PGN превышает 32 МБ. Разделите архив.')
  const games: Game[] = []
  let headers: Record<string, string> = {}
  let notes: PgnNote[] = []
  let branches: AnalysisBranch[] = []
  let plies: Ply[] = []
  let lines: Line[] = []
  let start = 0
  let clock: Clock = { w: 0, b: 0 }
  let outcome = ''

  function finish(end: number) {
    if (!lines.length && !Object.keys(headers).length) return
    if (lines.length > 1) throw new Error('Не закрыта скобка варианта.')
    const seed = headers.FEN ?? START
    const root = lines[0]
    const game = newGame({ ...defaultConfig, minutes: 0 }, seed)
    const result = outcome || headers.Result || '*'
    const final = root ? automaticOutcome(root.board) : undefined
    games.push({
      ...game, imported: true, unrated: true, plies, clock, headers: { ...headers, Result: result },
      outcome: result === '*' ? final : {
        reason: final?.reason ?? 'Результат PGN',
        winner: result === '1-0' ? 'w' : result === '0-1' ? 'b' : undefined,
      },
      pgn: { original: text.slice(start, end).trim(), notes, branches },
    })
    headers = {}; notes = []; branches = []; plies = []; lines = []; clock = { w: 0, b: 0 }; outcome = ''; start = end
  }

  function note(id: string, ply: number) {
    const last = notes.at(-1)
    if (last?.branch === id && last.ply === ply) return last
    const row: PgnNote = { branch: id, ply, comments: [], nags: [] }
    notes.push(row)
    return row
  }

  let offset = 0
  try {
    while (offset < text.length) {
      tokens.lastIndex = offset
      const matched = tokens.exec(text)
      if (!matched) throw new Error('Неизвестный символ или незакрытый комментарий.')
      const token = matched[0]
      const from = offset
      offset = tokens.lastIndex
      if (!token.trim() || token[0] === '%') continue
      if (token[0] === '[') {
        if (lines.length || outcome) finish(from)
        const header = token.match(/^\[\s*(\w+)\s+"(.*)"\s*\]$/s)!
        headers[header[1]] = header[2].replace(/\\(["\\])/g, '$1')
        continue
      }
      if (outcome && token[0] !== '{' && token[0] !== ';') finish(from)
      if (!lines.length) lines.push({ id: 'main', board: validatePosition(headers.FEN ?? START), at: 0, moves: [] })
      const line = lines[lines.length - 1]
      if (token === '(') {
        if (!line.before) throw new Error('Вариант указан до первого хода.')
        if (lines.length >= 64) throw new Error('Слишком много вложенных вариантов.')
        const at = line.moves.length - 1
        const id = crypto.randomUUID()
        lines.push({ id, parent: line.id, at, moves: line.moves.slice(0, at), board: new Chess(line.before) })
      } else if (token === ')') {
        if (!line.parent || line.moves.length === line.at) throw new Error('Неожиданное окончание варианта.')
        branches.push({ id: line.id, parent: line.parent, at: line.at, moves: line.moves, label: line.moves[line.at] })
        lines.pop()
      } else if (resultPattern.test(token)) {
        if (!line.parent) outcome = token
      } else if (token[0] === '{' || token[0] === ';') {
        const comment = token[0] === '{' ? token.slice(1, -1).trim() : token.slice(1).trim()
        const row = note(line.id, line.moves.length)
        row.comments.push(comment)
        const tag = clockTag(comment)
        if (tag) {
          row.clock = tag.raw
          const ply = plies.at(-1)
          if (!line.parent && ply) {
            clock = { ...clock, [line.board.turn() === 'w' ? 'b' : 'w']: tag.ms }
            ply.clock = clock
          }
        }
      } else if (/^(\$|[!?])/.test(token)) {
        if (line.moves.length === line.at) throw new Error('Аннотация указана до хода.')
        note(line.id, line.moves.length).nags.push(token)
      } else if (!/^\d+\.{1,3}$/.test(token)) {
        line.before = line.board.fen()
        let move
        try { move = line.board.move(token.replace(/0-0(-0)?/g, value => value.replaceAll('0', 'O'))) }
        catch { throw new Error('Недопустимый ход «' + token + '».') }
        line.moves.push(move.lan)
        if (!line.parent) plies.push({ uci: move.lan, spent: 0, clock })
      }
    }
    finish(text.length)
  } catch (error) {
    const row = text.slice(0, offset).split('\n').length
    throw new Error('PGN, партия ' + (games.length + 1) + ', строка ' + row + '. ' + (error instanceof Error ? error.message : String(error)))
  }
  if (!games.length) throw new Error('В тексте не найдено партий.')
  return games
}

import { Chess, SQUARES, type Square } from 'chess.js'
import { replay, play, START, sideName, opposite } from './chess'
import { inspectPosition, moveReasons } from './position-report'
import { displayScore, engineSearch, score } from './engine'
import { humanFinding, humanPolicy } from './human-moves'
import { describeChoice, moveTraits, stylePreference } from './opponents'
import { useLab } from './store'
import { identifyOpening, loadOpenings, openingGuide, openingIndex, openingName } from './study'
import type { Candidate, CoachContext, CoachMode, Fact, FactPacket } from './coach-types'
import type { EngineLine, Game, Opening, Review } from './types'

const files = 'abcdefgh'
const pieceNames = { p: 'пешка', n: 'конь', b: 'слон', r: 'ладья', q: 'ферзь', k: 'король' }
export const emptyContext: CoachContext = { scope: 'general', label: 'Начальная позиция', start: START, moves: [] }

export function lineAt(context: CoachContext) {
  const ply = Math.max(0, Math.min(context.ply ?? context.moves.length, context.moves.length))
  return replay(context.start, context.moves.slice(0, ply))
}

export function checkedLine(fen: string, source: string[], limit = 10) {
  if (!source.length || source.length > limit) return
  const board = new Chess(fen)
  const san: string[] = []
  for (const uci of source) {
    const move = play(board, uci)
    if (!move) return
    san.push(move.san)
  }
  return { uci: source, san }
}

export function moveReferences(question: string, legal: FactPacket['legal']) {
  const normalized = question.replace(/[‐‑–—−]/g, '-')
  const words = normalized.match(/(?:[a-h][1-8]){2}[qrbn]?|O-O(?:-O)?|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?/g) ?? []
  const piece = /кон[еёьяю]|конём/i.test(question) ? 'N' : /л[ао]дь/i.test(question) ? 'R' :
    /слон/i.test(question) ? 'B' : /ферз/i.test(question) ? 'Q' : /корол/i.test(question) ? 'K' : /пеш/i.test(question) ? 'P' : ''
  const result = new Set<string>()
  for (const word of words) {
    const exact = legal.filter(row => row.uci === word || row.san.replace(/[+#]$/, '') === word.replace(/[+#]$/, ''))
    const destination = /^[a-h][1-8]$/.test(word) && piece
    const found = destination ? legal.filter(row => row.uci.slice(2, 4) === word && (/^[KQRBN]/.exec(row.san)?.[0] ?? 'P') === piece) : exact
    if (found.length === 1) result.add(found[0].uci)
  }
  return [...result].slice(0, 3)
}

function pins(board: Chess) {
  const pinned: Square[] = []
  for (const color of ['w', 'b'] as const) {
    const king = board.findPiece({ color, type: 'k' })[0]
    if (!king) continue
    for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) {
      if (!dx && !dy) continue
      let blocker: Square | undefined
      for (let step = 1; step < 8; step++) {
        const file = files[files.indexOf(king[0]) + dx * step]
        const rank = Number(king[1]) + dy * step
        if (!file || rank < 1 || rank > 8) break
        const at = (file + rank) as Square
        const piece = board.get(at)
        if (!piece) continue
        if (!blocker && piece.color === color) { blocker = at; continue }
        if (blocker && piece.color !== color && (piece.type === 'q' || piece.type === (dx && dy ? 'b' : 'r'))) pinned.push(blocker)
        break
      }
    }
  }
  return pinned
}

const squareList = (pieces: { square: string }[]) => pieces.map(piece => piece.square)
const list = (names: string[]) => names.join(', ') || 'нет'

export function positionFacts(context: CoachContext, mode: CoachMode): FactPacket {
  const board = lineAt(context)
  const fen = board.fen()
  const node = context.scope + '/' + board.history().length + '/' + fen
  const legal = board.moves({ verbose: true }).map(move => ({ san: move.san, uci: move.lan }))
  const packet: FactPacket = { fen, node, context, turn: board.turn(), facts: [], legal, candidates: [], hidden: mode === 'guided' && Boolean(context.training?.hidden), warnings: [] }
  const add = (id: string, source: Fact['source'], text: string, squares?: string[]) => addFact(packet, id, source, text, squares)
  const view = inspectPosition(board)
  const player = sideName(board.turn())
  add('turn', 'rules', player + ' ходят. ' + (board.isCheckmate() ? 'Мат.' : board.isStalemate() ? 'Пат.' : board.inCheck() ? 'Король под шахом.' : 'Легальных ходов ' + legal.length + '.'))
  add('phase', 'heuristic', 'Стадия позиции · ' + view.phase.toLowerCase() + '.')
  add('material', 'position', 'Материал в условных пешках · белые ' + view.white.material + ', чёрные ' + view.black.material + '.')
  const last = board.history({ verbose: true }).at(-1)
  if (last) add('last', 'rules', 'Последний ход · ' + last.san + '.', [last.from, last.to])
  if (last && !packet.hidden) {
    const detail = moveReasons(new Chess(last.before), last.lan)
    if (detail) add('last-position', 'position', detail.lines.join(' '), [last.from, last.to, ...detail.centerGained])
  }
  if (context.training) add('exercise', 'exercise', context.training.label)
  if (!packet.hidden && context.opponent) {
    const opponent = context.opponent
    add('opponent-config', 'archive', 'Соперник · ' + opponent.name + ' · ' + opponent.engine + ' · характер «' + opponent.profile + '».')
    if (opponent.book) add('opponent-book', 'archive', 'Книга на последнем ходе · ' + opponent.book + '.')
    if (opponent.decision) add('opponent-choice', 'archive', 'Журнал фактического выбора · ' + describeChoice(opponent.decision) + '.')
  }
  const castles = legal.filter(move => /^O-O/.test(move.san))
  if (!packet.hidden) add('castle', 'rules', 'Доступные сейчас рокировки · ' + list(castles.map(move => move.san)) + '.')
  for (const army of [view.white, view.black]) {
    const name = sideName(army.side), id = army.side
    add('center-' + id, 'position', name + ' контролируют центральные поля · ' + list(army.centerControl) + '.', army.centerControl)
    add('development-' + id, 'heuristic', name + ' · фигур вне исходной горизонтали ' + army.active.length + '.', squareList(army.active))
    add('king-' + id, 'heuristic', name + ' · пешек рядом с королём ' + army.shelter + ', атакуемых соседних полей ' + army.pressure.length + '.', [army.king, ...army.pressure])
    add('pawns-' + id, 'position', name + ' · проходные ' + list(squareList(army.passed)) + ', изолированные ' +
      list(squareList(army.isolated)) + ', сдвоенные на вертикалях ' + list(army.doubledFiles) + '.', [...squareList(army.passed), ...squareList(army.isolated)])
    if (!packet.hidden) {
      add('pressure-' + id, 'position', name + ' · под ударом ' + list(squareList(army.attacked)) +
        ', без защиты ' + list(squareList(army.undefended)) + '. Это геометрия, а выигрыш материала требует расчёта.', squareList(army.attacked))
      const halfOpen = [...files].filter(file => !board.findPiece({ type: 'p', color: army.side }).some(sq => sq[0] === file))
        .filter(file => board.findPiece({ type: 'p', color: opposite(army.side) }).some(sq => sq[0] === file))
      const territory = SQUARES.filter(sq => (army.side === 'w' ? Number(sq[1]) >= 5 : Number(sq[1]) <= 4) && board.isAttacked(sq, army.side)).length
      add('space-' + id, 'heuristic', name + ' · контролируемых полей на чужой половине ' + territory + ', полуоткрытые вертикали ' + list(halfOpen) + '.')
    }
  }
  const open = [...files].filter(file => !board.board().flat().some(piece => piece?.type === 'p' && piece.square[0] === file))
  if (!packet.hidden) {
    if (open.length) add('files', 'position', 'Открытые вертикали · ' + list(open) + '.')
    const linked = pins(board)
    if (linked.length) add('pins', 'position', 'Абсолютные связки на полях ' + list(linked) + '.', linked)
    const captures = board.moves({ verbose: true }).filter(move => move.captured)
    if (captures.length) add('exchanges', 'rules', 'Легальные взятия · ' + list(captures.slice(0, 8).map(move => move.san)) + '.', captures.map(move => move.to))
  }
  return packet
}

export function addFact(packet: FactPacket, id: string, source: Fact['source'], statement: string, squares?: string[]) {
  const value: Fact = { id, source, statement, position: packet.node, squares, confidence: source === 'heuristic' ? 'approximate' : undefined }
  const index = packet.facts.findIndex(fact => fact.id === id)
  if (index >= 0) packet.facts[index] = value
  else packet.facts.push(value)
}

export async function addOpeningFacts(packet: FactPacket, games: Game[], own: Opening[]) {
  const catalog = await loadOpenings()
  const history = lineAt(packet.context).history({ verbose: true })
  const known = [...catalog, ...own].find(row => row.id === packet.context.openingId) ??
    (packet.context.start === START ? identifyOpening({ fen: START, plies: history.map(move => ({ uci: move.lan })) } as Game, openingIndex(catalog)) : undefined)
  if (!known) return
  addFact(packet, 'opening', 'catalog', openingName(known) + ' · ECO ' + known.eco + '.')
  const hints = openingGuide(known)
  if (hints?.length) addFact(packet, 'opening-notes', 'catalog', hints.join(' ').slice(0, 680))
  const family = known.name.split(':')[0]
  const variants = catalog.filter(row => row.id !== known.id && row.name.startsWith(family + ':')).slice(0, 5)
  if (variants.length) addFact(packet, 'opening-variants', 'catalog', 'Варианты каталога · ' + variants.map(row => openingName(row)).join(', ') + '.')
  const index = openingIndex(catalog)
  const sample = games.filter(game => game.imported && game.outcome && identifyOpening(game, index)?.name.split(':')[0] === family)
  if (sample.length) addFact(packet, 'opening-results', 'archive', 'Локальный архив PGN · ' + sample.length + ' партий, побед белых ' +
    sample.filter(game => game.outcome?.winner === 'w').length + ', побед чёрных ' + sample.filter(game => game.outcome?.winner === 'b').length + '.')
}

function insertCandidate(packet: FactPacket, line: EngineLine, source: 'stockfish', best?: EngineLine) {
  const moves = checkedLine(packet.fen, line.pv.slice(0, 8))
  if (!moves) return
  const id = 'move-' + moves.uci[0]
  const candidate: Candidate = { id, ...moves, score: displayScore(line), cp: line.centipawns ?? undefined,
    mate: line.mate, depth: line.depth, source, loss: best && best.mate === null && line.mate === null ? Math.max(0, score(best) - score(line)) : undefined }
  const previous = packet.candidates.findIndex(row => row.id === id)
  if (previous < 0) packet.candidates.push(candidate)
  else packet.candidates[previous] = candidate
  const tactical = moveReasons(new Chess(packet.fen), candidate.uci[0])
  if (tactical) {
    addFact(packet, id, source, candidate.san.join(' ') + ' · оценка ' + candidate.score + ', глубина ' + candidate.depth + '. ' + tactical.lines.slice(0, 2).join(' '), [tactical.move.from, tactical.move.to])
    const attacks = tactical.child.board().flat().filter(piece => piece && piece.color === tactical.child.turn() && piece.type !== 'p')
      .filter(piece => tactical.child.attackers(piece!.square, tactical.move.color).includes(tactical.move.to))
    if (attacks.length >= 2) addFact(packet, 'fork-' + candidate.uci[0], 'position', 'После ' + tactical.move.san + ' фигура атакует ' +
      attacks.map(piece => pieceNames[piece!.type] + ' ' + piece!.square).join(' и ') + '. Защита проверяется по продолжению.', attacks.map(piece => piece!.square))
  }
}

export async function calculateFacts(packet: FactPacket, mode: CoachMode, requested: string[], signal: AbortSignal, priority = 1, explainLast = false) {
  signal.throwIfAborted()
  if (packet.hidden || !packet.legal.length) return
  const moves = packet.context.moves.slice(0, packet.context.ply ?? packet.context.moves.length)
  const thorough = mode === 'analysis' || mode === 'deep'
  const request = { fen: packet.context.start, moves, depth: thorough ? 16 : 12, timeMs: thorough ? 470 : 240, threads: 1, hash: 32, priority }
  if (packet.context.training?.solution?.length) {
    const validated = checkedLine(packet.fen, packet.context.training.solution.slice(0, 8))
    if (validated && !packet.candidates.some(row => row.id === 'exercise-line')) {
      packet.candidates.push({ ...validated, id: 'exercise-line', source: 'exercise' })
    }
  }
  const result = await engineSearch('coach-tool', { ...request, multiPv: thorough ? 4 : 3 })
  signal.throwIfAborted()
  const best = result.lines[0]
  result.lines.forEach(line => insertCandidate(packet, line, 'stockfish', best))
  for (const uci of requested.filter(move => packet.legal.some(row => row.uci === move)).slice(0, 3)) {
    signal.throwIfAborted()
    const response = await engineSearch('coach-tool', { ...request, roots: [uci], multiPv: 1 })
    if (response.lines[0]?.pv[0] === uci) insertCandidate(packet, response.lines[0], 'stockfish', best)
  }
  const board = lineAt(packet.context)
  const last = board.history({ verbose: true }).at(-1)
  if (last && (mode === 'analysis' || explainLast)) {
    signal.throwIfAborted()
    const previous = (await engineSearch('coach-tool', { ...request, moves: moves.slice(0, -1), multiPv: 1 })).lines[0]
    if (best && previous && previous.mate === null && best.mate === null) {
      addFact(packet, 'last-loss', 'stockfish', 'Последний ход ' + last.san + ' · до ' + displayScore(previous) +
        ', после ' + displayScore(best, -1) + ' с точки зрения сыгравшей стороны. Примерная потеря ' + Math.max(0, score(previous) + score(best)) + ' сп.')
    }
  }
  if (mode === 'analysis') {
    signal.throwIfAborted()
    try {
      const profile = useLab.getState().games.find(row => row.id === packet.context.gameId)?.config
      const elo = packet.context.opponent?.modelRating ?? 1500
      const maia = await humanPolicy('coach-tool', board, { ...request, elo }, 'maia3', () => !signal.aborted)
      packet.candidates.forEach(row => {
        const move = maia.find(move => move.uci === row.uci[0])
        if (move) {
          row.maiaRank = move.rank
          row.maiaProbability = move.probability
          row.naturalness = humanFinding(row.loss ?? 0, move.rank).label
        }
        const traits = moveTraits(board, row.uci[0])
        if (traits && profile && packet.context.opponent) row.styleFit = Math.round(stylePreference(profile.style, traits))
      })
      if (maia.length) addFact(packet, 'human', 'maia3', 'Maia-3 · ' + maia.length + ' кандидатов при входном Elo ' + elo +
        (maia[0].probability != null ? '. Числа описывают распределение модели по легальным ходам.' : '. Доступны ранги UCI.'))
    } catch (error) { if (!signal.aborted) packet.warnings.push('Ранги Maia-3 недоступны: ' + String(error)) }
  }
}

export function reviewFacts(packet: FactPacket, review?: Review, game?: Game) {
  if (game?.outcome) addFact(packet, 'game-result', 'archive', 'Результат партии · ' + game.outcome.reason +
    (game.outcome.winner ? ' · победа стороны ' + sideName(game.outcome.winner) : '') + '.')
  if (!review?.moves.length) return
  const critical = [...review.moves].sort((a, b) => b.loss - a.loss).slice(0, 3)
  critical.forEach(step => addFact(packet, 'review-' + step.ply, 'stockfish', 'Полуход ' + step.ply + ' · ' + step.san + ' · ' + step.label + ' · потеря ' + step.loss + ' сп.'))
  const strong = review.moves.filter(move => move.loss < 15).slice(0, 3)
  if (strong.length) addFact(packet, 'review-good', 'stockfish', 'Сильные решения в отчёте · ' + strong.map(row => row.ply + ' ' + row.san).join(', ') + '.')
  const exercise = critical.find(move => move.loss >= 50 && checkedLine(move.fen, [move.best]))
  if (exercise) addFact(packet, 'review-exercise-' + exercise.ply, 'exercise',
    'Упражнение из партии · найдите более точный ход в позиции перед полуходом ' + exercise.ply + '.')
}

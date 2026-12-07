import { addFact, addOpeningFacts, calculateFacts, lineAt, moveReferences, reviewFacts } from './chess-facts'
import { useLab } from './store'
import { average, gameStats, loadOpenings, openingName } from './study'
import { classifyErrors, errorBreakdown, personalReviews, computeSkills, dueCards, skillsSummary, ERROR_CATEGORIES } from '../training'
import type { CoachMode, CoachStage, FactPacket } from './coach-types'

export const toolNames = [
  'analyze_position', 'analyze_move', 'compare_moves', 'get_legal_moves', 'get_position_facts',
  'get_opening_info', 'get_engine_variations', 'get_threats', 'get_material_balance', 'get_game_history',
  'get_game_statistics', 'get_previous_mistakes', 'get_repertoire', 'get_training_results',
] as const
type Tool = typeof toolNames[number]
const meaning: Record<Tool, string> = {
  analyze_position: 'Рассчитать позицию Stockfish', analyze_move: 'Проверить конкретный легальный ход Stockfish',
  compare_moves: 'Сравнить конкретные легальные ходы', get_legal_moves: 'Взять список легальных SAN и UCI',
  get_position_facts: 'Получить позиционные признаки', get_opening_info: 'Взять сведения из локального каталога дебютов',
  get_engine_variations: 'Получить подтверждённые PV', get_threats: 'Оценить угрозы и размены', get_material_balance: 'Получить баланс материала',
  get_game_history: 'Прочитать последние ходы текущей линии', get_game_statistics: 'Получить локальную выборку партий',
  get_previous_mistakes: 'Прочитать ошибки из сохранённых разборов', get_repertoire: 'Прочитать личный дебютный репертуар',
  get_training_results: 'Получить реальные результаты тактики и эндшпилей',
}

export const toolsForModel = toolNames.map(name => ({ type: 'function', function: { name, description: meaning[name],
  parameters: { type: 'object', properties: ['analyze_move','compare_moves'].includes(name) ?
    { moves: { type: 'array', items: { type: 'string' }, maxItems: 3, description: 'Только легальные ходы из позиции в UCI' } } : {} } } }))

export function buildToolRunner(packet: FactPacket, mode: CoachMode, signal: AbortSignal, stage: (value: CoachStage) => void) {
  let calls = 0
  let played = false
  return async (id: string, args: Record<string, unknown> = {}) => {
    if (!(toolNames as readonly string[]).includes(id) || ++calls > 5) return { error: 'Инструмент недоступен или достигнут предел.' }
    signal.throwIfAborted()
    const state = useLab.getState()
    const name = id as Tool
    if (['analyze_position','analyze_move','compare_moves','get_engine_variations','get_threats'].includes(name)) {
      if (packet.hidden) return { hintOnly: true }
      const requested = Array.isArray(args.moves) ? args.moves.filter((move): move is string =>
        typeof move === 'string' && packet.legal.some(row => row.uci === move)).slice(0, 3) : []
      if (['analyze_move','compare_moves'].includes(name) && !requested.length) return { error: 'Укажите легальный ход.' }
      if (!(played && !requested.length)) {
        stage('engine')
        const priority = state.settings[0].llm.priority
        try { await calculateFacts(packet, args.human === true ? 'analysis' : mode, requested, signal, priority === 'coach' ? 0 : priority === 'game' || priority === 'economy' ? 2 : 1, args.last === true) }
        catch (error) {
          signal.throwIfAborted()
          packet.warnings.push('Stockfish недоступен для этого расчёта: ' + String(error))
        }
        played = true
      }
      return { candidates: packet.candidates.map(({ id, san, score, maiaRank }) => ({ id, san, score, maiaRank })) }
    }
    stage('facts')
    switch (name) {
      case 'get_legal_moves': return { moves: packet.hidden ? undefined : packet.legal }
      case 'get_position_facts': return { ids: packet.facts.map(row => row.id) }
      case 'get_material_balance': return { fact: packet.facts.find(row => row.id === 'material') }
      case 'get_game_history': {
        const line = lineAt(packet.context).history().slice(-16)
        addFact(packet, 'tool-history', 'archive', 'Последние ходы выбранной линии · ' + (line.join(' ') || 'начальная позиция') + '.')
        return { line }
      }
      case 'get_opening_info': {
        await addOpeningFacts(packet, state.games, state.customOpenings).catch(() => undefined)
        return { facts: packet.facts.filter(row => row.id.startsWith('opening')) }
      }
      case 'get_repertoire': {
        const entries = new Set(state.openings.filter(row => row.repertoire).map(row => row.id))
        const chosen = [...await loadOpenings(), ...state.customOpenings].filter(row => entries.has(row.id))
        addFact(packet, 'tool-repertoire', 'archive', 'Локальный репертуар · ' + chosen.length + ' линий. ' +
          chosen.slice(0, 6).map(row => openingName(row)).join(', '))
        return { count: chosen.length }
      }
      case 'get_game_statistics': {
        const stats = gameStats(state.games, state.reviews)
        addFact(packet, 'player-record', 'archive', 'Партий против движка · ' + stats.games.length + ', побед ' + stats.wins +
          ', поражений ' + stats.losses + ', ничьих ' + stats.draws + '. ' +
          (stats.accuracy == null ? 'Средняя точность пока неизвестна.' : 'Средняя точность по разобранным ходам ' + stats.accuracy.toFixed(1) + '%.'))
        const grouped = new Map<string, { total: number; wins: number }>()
        for (const game of stats.games) {
          const key = game.config.engineName ?? game.config.engine
          const item = grouped.get(key) ?? { total: 0, wins: 0 }
          item.total++
          if (game.outcome?.winner === game.config.player) item.wins++
          grouped.set(key, item)
        }
        if (grouped.size) addFact(packet, 'player-engines', 'archive', 'Побед / партий по движкам · ' +
          [...grouped].slice(0, 8).map(([key, row]) => key + ' ' + row.wins + '/' + row.total).join(', ') + '.')
        return { games: stats.games.length }
      }
      case 'get_previous_mistakes': {
        const game = state.games.find(row => row.id === packet.context.gameId)
        const review = state.reviews.find(row => row.id === game?.id)
        reviewFacts(packet, review, game)
        const own = personalReviews(state.games, state.reviews).flatMap(row => row.moves)
        for (const phase of ['opening','middle','end'] as const) {
          const moves = own.filter(row => row.phase === phase)
          const ru = { opening: 'Дебют', middle: 'Миттельшпиль', end: 'Эндшпиль' }[phase]
          addFact(packet, 'player-' + phase, 'archive', ru + ' · ошибок ' + moves.filter(row => row.loss >= 100).length + ' из ' + moves.length +
            ' разобранных ходов' + (moves.length > 0 ? ', средняя потеря ' + Math.round(average(moves.map(row => row.loss)) ?? 0) + ' сп.' : '.'))
        }
        const categories = errorBreakdown(classifyErrors(state.games, state.reviews)).byCategory
        const frequent = [...categories].filter(([, row]) => row.confirmed >= 2)
          .sort((a, b) => b[1].confirmed - a[1].confirmed).slice(0, 3)
          .map(([id, row]) => (ERROR_CATEGORIES.find(cat => cat.id === id)?.name ?? id) + ' (' + row.confirmed + ')')
        if (frequent.length) addFact(packet, 'player-error-types', 'archive',
          'Повторяющиеся типы ошибок · ' + frequent.join(', ') + '.')
        return { ownMoves: own.length }
      }
      case 'get_training_results': {
        const solved = state.attempts.filter(row => row.success).length
        const completed = state.endgames.filter(row => row.success).length
        addFact(packet, 'player-training', 'archive', 'Тактика · ' + solved + '/' + state.attempts.length +
          ' успешных попыток. Эндшпили · ' + completed + '/' + state.endgames.length + '.')
        const skills = computeSkills({ games: state.games, reviews: state.reviews, attempts: state.attempts, openings: state.openings, endgames: state.endgames, exercises: state.exercises })
        const summary = skillsSummary(skills)
        if (summary.rated.length) addFact(packet, 'player-skills', 'archive', 'Уровень навыков (0–100) · ' +
          summary.rated.map(row => row.name + ' ' + Math.round(row.score!) + ' (наблюдений: ' + row.sampleSize + (row.level === 'low' ? ', предварительно' : '') + ')').join(', ') + '.')
        if (summary.weakest.length) addFact(packet, 'player-weak-skills', 'archive', 'Слабые навыки · ' +
          summary.weakest.map(row => row.name + ' ' + Math.round(row.score!)).join(', ') + '.')
        const due = dueCards(state.srs)
        if (due.length) addFact(packet, 'player-due', 'archive', 'Карточек к повторению · ' + due.length + '.')
        return { solved, completed, due: due.length }
      }
      default: return {}
    }
  }
}

export async function collectForQuestion(packet: FactPacket, mode: CoachMode, question: string, tool: ReturnType<typeof buildToolRunner>) {
  const refs = moveReferences(question, packet.legal)
  const personal = /мне (следует|подходит)|мои |я повторяю|я чаще|мне сейчас|слабые (сторон|навыки)|статистик|план (занятия|трениров)/i.test(question)
  if (personal) for (const name of ['get_game_statistics','get_previous_mistakes','get_training_results','get_repertoire']) await tool(name)
  if (mode === 'opening' || packet.context.openingId || /дебют|ECO/i.test(question)) await tool('get_opening_info')
  if (mode === 'review' && !personal) await tool('get_previous_mistakes')
  if (!packet.hidden && (!personal || refs.length)) await tool(refs.length > 1 ? 'compare_moves' : refs.length ? 'analyze_move' : 'analyze_position',
    { moves: refs, last: /последн|ошиб/i.test(question), human: /maia|естеств|находимост|человеческ/i.test(question) })
}

import { Chess } from 'chess.js'
import { moveReasons } from './position-report'
import { moveReferences } from './chess-facts'
import { factsAnswer } from './coach-answer'
import type { CoachAnswer, CoachMode, CoachProvider, FactPacket } from './coach-types'

export function chooseCoach(provider: CoachProvider, automatic: boolean, mode: CoachMode, question: string, force?: 'smart' | 'ai') {
  if (provider === 'off' && !force) return 'off'
  if (force) return force
  if (provider !== 'hybrid') return provider
  if (!automatic || mode === 'guided' || /легал|материал|угроз|подсвет|ECO|оценк|последн|проверь ход|назови дебют/i.test(question)) return 'smart'
  return mode === 'deep' || /почему|объясни|сравни|как мне|какой план/i.test(question) ? 'ai' : 'smart'
}

export function smartAnswer(packet: FactPacket, mode: CoachMode, question: string, hintStep = 0, warning?: string): CoachAnswer {
  const base = factsAnswer(packet, mode, warning)
  const select = (pattern: RegExp) => packet.facts.filter(row => pattern.test(row.id))
  if (packet.hidden) {
    const motif = packet.context.training?.label ?? ''
    const strategy = /эндшпиль|корол|пешк|превращ/i.test(motif)
    const hints = strategy ? [
      'Начните с королей. Чей король может ограничить движение соперника?',
      'Определите, какой из легальных ходов приближает вашу фигуру к цели и сохраняет защиту.',
      'Для каждого кандидата назовите лучший ответ соперника и проверьте, сохраняется ли ваш замысел.',
    ] : [
      'Какие шахи и взятия доступны стороне хода? Сначала рассмотрите ходы, на которые у соперника меньше ответов.',
      'Проверьте защищённость фигур и возможность двойного удара. Какая фигура может создать две угрозы за один ход?',
      'Просчитайте ответ на каждый кандидат. Если после лучшего ответа соперника идея исчезает, переходите к следующему ходу.',
    ]
    return { ...base, provider: 'smart', explanation: hints[Math.min(hintStep, 2)], facts: select(/^(turn|king|center)/).slice(0, 4),
      squares: [], candidates: [], followUps: ['Следующая подсказка'] }
  }
  const last = /последн|ошиб|потер/i.test(question)
  const threats = /угроз|связк|вилк|защит|атак|безопас/i.test(question)
  const structure = /пеш|пространств|структур|вертикал/i.test(question)
  const personal = /мне |мои |я повторяю|слабые/i.test(question)
  const opening = mode === 'opening' || /дебют|ECO/i.test(question)
  const opponent = /соперник|компьютер|maia|естеств|характер|движок/i.test(question)
  const chosen = mode === 'review' ? select(/^(game-result|review|opening$)/) :
    opponent ? select(/^(opponent|human|opening|last)/) :
    last ? select(/^(last|review|material)/) : threats ? select(/^(turn|pressure|king|pins|fork|exchanges)/) :
    structure ? select(/^(pawns|space|files|material)/) : personal ? select(/^(player|tool)/) :
    opening ? select(/^(opening|center|pawns)/) : select(/^(compare|turn|phase|material|center|development|king)/)
  const requested = moveReferences(question, packet.legal)
  const candidate = packet.candidates.find(row => requested.includes(row.uci[0])) ?? base.candidates[0]
  const reasons = candidate ? moveReasons(new Chess(packet.fen), candidate.uci[0])?.lines ?? [] : []
  let explanation = chosen.slice(0, mode === 'quick' ? 3 : 5).map(row => row.statement).join('\n\n')
  if (candidate && !personal && !last) {
    const alternative = packet.candidates.find(row => row.id !== candidate.id && requested.includes(row.uci[0])) ??
      base.candidates.find(row => row.id !== candidate.id)
    explanation += '\n\n**' + candidate.san[0] + '**. ' + reasons.join(' ') +
      (candidate.loss != null && candidate.loss > 0 ? ' Потеря относительно первой линии Stockfish — ' + candidate.loss + ' сп.' : '') +
      (alternative?.score ? ' Альтернатива ' + alternative.san[0] + ' · ' + alternative.score + ' по оценке Stockfish.' : '')
  }
  if (personal && !chosen.some(row => /^player-(opening|middle|end)$/.test(row.id) && !/из 0/.test(row.statement))) {
    explanation += '\n\nДля разбора повторяющихся ошибок сначала разберите хотя бы одну свою партию.'
  }
  if (opening && !chosen.some(row => row.id === 'opening')) explanation += '\n\nЛокальный каталог не определил дебют для этой позиции.'
  if (opponent && !chosen.some(row => row.id === 'opponent-choice')) explanation += '\n\nДля этого хода нет записи о выборе соперника.'
  if (last && !chosen.some(row => row.id === 'last')) explanation += '\n\nУ выбранной позиции нет предыдущего хода.'
  const facts = chosen.length ? chosen.slice(0, 10) : base.facts
  return { ...base, provider: 'smart', explanation: explanation.trim() || base.explanation,
    candidates: requested.length ? [...new Map([...packet.candidates.filter(row => requested.includes(row.uci[0])), ...base.candidates]
      .map(row => [row.id, row])).values()].slice(0, 5) : base.candidates,
    facts, squares: [...new Set(facts.flatMap(row => row.squares ?? []))].slice(0, 12),
    training: [threats ? 'Проверьте принудительные ответы соперника на обеих досках сравнения.' :
      structure ? 'Откройте позицию в анализе и проверьте, какие пешечные размены меняют структуру.' :
        'Проверьте основную линию и один альтернативный ход в пошаговом просмотре.'] }
}

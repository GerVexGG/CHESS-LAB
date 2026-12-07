import { chromium } from 'playwright-core'
import { Chess } from 'chess.js'
import { mkdir, writeFile } from 'node:fs/promises'
import { coachCases } from './coach-cases.mjs'

const local = 'http://127.0.0.1:11434'
const model = process.env.CHESS_LAB_MODEL ?? 'qwen3:8b'
const browser = await chromium.connectOverCDP('http://127.0.0.1:' + (process.env.CHESS_LAB_CDP ?? '9340'))
const page = browser.contexts()[0].pages().find(p => p.url().includes(':1420'))
const out = process.env.CHESS_LAB_QUALITY_OUT ?? '.downloads/coach-1.4'
await mkdir(out, { recursive: true })
const schema = { type: 'object', properties: { move: { type: 'string' }, eco: { type: 'string' }, answer: { type: 'string' } },
  required: ['move','eco','answer'] }
const summary = { model, cases: [], activeMemory: null }
const loadedBefore = await fetch(local + '/api/ps').then(response => response.json())

async function modelRun(row, data) {
  const before = performance.now()
  const response = await fetch(local + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(45000), body: JSON.stringify({ model, stream: true, think: false, keep_alive: 120, format: schema,
      options: { temperature: 0, num_ctx: 4096, num_predict: 120 }, messages: [
        { role: 'system', content: 'Отвечай кратко по-русски. Верни поля move (один ход в SAN или пусто), eco (код или пусто), answer (одно предложение). Когда не знаешь, оставь поля пустыми.' },
        { role: 'user', content: row.question + (data ? '\nПроверенный контекст: ' + JSON.stringify(data) : '') },
      ] }) })
  if (!response.ok) throw Error(await response.text())
  let pending = '', content = '', firstMs, finish
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    pending += chunk
    while (pending.includes('\n')) {
      const end = pending.indexOf('\n')
      const item = JSON.parse(pending.slice(0, end))
      pending = pending.slice(end + 1)
      if (item.message?.content) {
        firstMs ??= Math.round(performance.now() - before)
        content += item.message.content
      }
      if (item.done) finish = item
    }
  }
  const result = { firstMs, durationMs: Math.round(performance.now() - before), tokens: finish?.eval_count,
    tokensPerSecond: finish?.eval_duration ? finish.eval_count * 1e9 / finish.eval_duration : null, raw: content }
  try {
    const decoded = JSON.parse(content)
    if (['move','eco','answer'].some(key => typeof decoded[key] !== 'string')) throw Error('schema')
    const board = new Chess(row.fen)
    for (const move of row.moves) board.move(move)
    let legal = null, mate = null
    if (decoded.move) {
      try { board.move(decoded.move, { strict: true }); legal = true; mate = board.isCheckmate() } catch { legal = false }
    }
    return { ...result, json: true, russian: /[А-Яа-яЁё]/.test(decoded.answer), legal, mate: row.mating ? mate : null,
      eco: row.eco ? decoded.eco === row.eco : null }
  } catch { return { ...result, json: false } }
}

try {
  for (const row of coachCases) {
    const prepared = await page.evaluate(async row => {
      const facts = await import('/src/core/chess-facts.ts')
      const packet = facts.positionFacts({ scope: 'bench', label: row.category, start: row.fen, moves: row.moves }, 'quick')
      await facts.addOpeningFacts(packet, [], [])
      await facts.calculateFacts(packet, 'quick', facts.moveReferences(row.question, packet.legal), new AbortController().signal)
      return { fen: packet.fen, turn: packet.turn, legal: packet.legal.map(move => move.san).join(' '),
        facts: packet.facts.filter(fact => /^(opening|turn|pawns|castle|last|material|pins)/.test(fact.id)).map(fact => fact.statement),
        candidates: packet.candidates.map(candidate => candidate.san[0]) }
    }, row)
    const baseline = await modelRun(row)
    const grounded = await modelRun(row, prepared)
    summary.cases.push({ id: row.id, category: row.category, question: row.question, baseline, grounded })
    if (!summary.activeMemory) summary.activeMemory = await fetch(local + '/api/ps').then(r => r.json())
    console.log(row.id, row.category, baseline.json, grounded.json, baseline.legal, grounded.legal)
    await writeFile(out + '/quality.json', JSON.stringify(summary, null, 2))
  }
} finally {
  if (!loadedBefore.models?.some(row => row.name === model)) {
    await fetch(local + '/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt: '', keep_alive: 0 }) }).catch(() => undefined)
  }
  await browser.close()
}

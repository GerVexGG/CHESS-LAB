import { Chess } from 'chess.js'
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'

mkdirSync('public/data', { recursive: true })
const openings = []
for (const file of readdirSync('.downloads/openings').sort()) {
  const text = readFileSync('.downloads/openings/' + file, 'utf8').trim()
  for (const row of text.split(/\r?\n/).slice(1)) {
    const [eco, name, pgn] = row.split('\t')
    const board = new Chess()
    board.loadPgn(pgn)
    const moves = board.history({ verbose: true }).map(m => m.lan)
    openings.push({ id: eco + '-' + openings.length, eco, name, moves, key: board.fen().split(' ').slice(0, 4).join(' ') })
  }
}
writeFileSync('public/data/openings.json', JSON.stringify(openings))
console.log(openings.length + ' openings')

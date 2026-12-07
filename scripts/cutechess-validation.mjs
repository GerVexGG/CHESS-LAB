import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { resolve, dirname, join } from 'node:path'
import { Chess } from 'chess.js'

const cli = process.argv[2]
if (!cli) throw Error('Usage: node scripts/cutechess-validation.mjs PATH_TO_CUTECHESS_CLI [1–12 pairs per level]')
const pairs = Number(process.argv[3] ?? 1)
if (!Number.isInteger(pairs) || pairs < 1 || pairs > 12) throw Error('Enter 1–12 pairs per level.')
const stockfish = resolve('src-tauri/resources/engines/stockfish/stockfish.exe')
const library = JSON.parse(await readFile('.downloads/engine-hub/library.json', 'utf8'))
const rodent = library.find(row => row.id === 'rodent').exe
const outputRoot = resolve('.downloads/strength-1.6.2')
await mkdir(outputRoot, { recursive: true })
const output = await mkdtemp(join(outputRoot, 'cutechess-results-'))
const suite = [
  'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6', 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7',
  'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6', 'e4 e6 d4 d5 Nc3 Bb4 e5 c5',
  'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6', 'c4 e5 Nc3 Nf6 g3 d5 cxd5 Nxd5',
  'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5', 'Nf3 d5 g3 c5 Bg2 Nc6 O-O e5',
  'd4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4', 'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6',
  'e4 d5 exd5 Qxd5 Nc3 Qa5', 'e4 e5 f4 exf4 Nf3 g5',
].map(line => {
  const board = new Chess()
  for (const san of line.split(' ')) board.move(san)
  return board.fen().split(' ').slice(0, 4).join(' ') + ' ;'
})
const elo = (exe, value, depth) => ({ exe, settings: ['option.UCI_LimitStrength=true', 'option.UCI_Elo=' + value, ...(depth ? ['depth=' + depth] : [])] })
const levels = [400, 600, 800, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2400, 2600]
const requested = process.argv.slice(4).map(Number)
const configurations = levels.map(target => {
  if (target < 800) return { target, candidate: { exe: stockfish,
    settings: ['option.UCI_LimitStrength=false', 'option.Skill Level=' + 0, 'depth=' + (target === 400 ? 1 : 2)] },
    reference: elo(rodent, 800) }
  if (target <= 1200) return { target, candidate: elo(rodent, target), reference: elo(rodent, target === 800 ? 1000 : 800) }
  return { target, candidate: elo(stockfish, target), reference: elo(stockfish, target < 1800 ? 1600 : 2000) }
})
const report = []
let running
process.once('SIGINT', () => { running?.kill(); process.exitCode = 130 })
for (const [index, item] of configurations.entries()) {
  if (process.exitCode) break
  if (requested.length && !requested.includes(item.target)) continue
  const { target, candidate, reference } = item
  const openings = join(output, 'starts-' + target + '.epd')
  const pgn = join(output, target + '.pgn')
  await writeFile(openings, suite.map((_, offset) => suite[(index + offset) % suite.length]).join('\n') + '\n')
  const uciArgs = (name, side) => ['-engine', 'name=' + name, 'cmd=' + side.exe, 'dir=' + dirname(side.exe), ...side.settings]
  const args = [...uciArgs('Candidate-' + target, candidate), ...uciArgs('Reference-' + target, reference),
    '-each', 'proto=uci', 'st=0.10', 'timemargin=250', 'option.Threads=1', 'option.Hash=32',
    '-openings', 'file=' + openings, 'format=epd', 'order=sequential',
    '-games', '2', '-rounds', String(pairs), '-repeat', '-concurrency', '1', '-maxmoves', '100', '-pgnout', pgn, 'fi']
  const outcome = await new Promise((done, fail) => {
    running = spawn(resolve(cli), args, { windowsHide: true, cwd: dirname(resolve(cli)), stdio: ['ignore', 'pipe', 'pipe'] })
    let log = ''
    running.stdout.on('data', data => { log += data })
    running.stderr.on('data', data => { log += data })
    running.on('error', fail)
    running.on('close', code => done({ code, log }))
  })
  await writeFile(join(output, target + '.log'), outcome.log)
  const finished = outcome.log.split(/\r?\n/).filter(line => line.includes('Finished game'))
  report.push({ target, candidate, reference, pairs, finished, code: outcome.code })
  await writeFile(join(output, 'results.json'), JSON.stringify(report, null, 2))
  console.log(target, outcome.code, finished)
  if (outcome.code) throw Error('Cute Chess exited with ' + outcome.code + '. See ' + output)
}
console.log(output)

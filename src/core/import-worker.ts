import { parsePgn } from './pgn'

self.addEventListener('message', ({ data }: MessageEvent<string>) => {
  try { self.postMessage({ games: parsePgn(data) }) }
  catch (error) { self.postMessage({ error: error instanceof Error ? error.message : String(error) }) }
})

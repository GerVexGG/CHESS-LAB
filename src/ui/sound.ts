import type { Move } from 'chess.js'
import { useLab } from '../core/store'
import type { SoundEvent } from './appearance'

const notes: Record<SoundEvent, number[]> = {
  move: [370], capture: [235, 160], check: [440, 659], castle: [280, 360], promotion: [392, 523, 784],
  start: [294, 440], end: [392, 330], win: [392, 494, 659], loss: [392, 330, 262],
  correct: [523, 659, 784], mistake: [220, 196],
}
let audio: AudioContext | undefined

export function moveCue(move?: Move): SoundEvent {
  if (move?.promotion) return 'promotion'
  if (move?.isKingsideCastle() || move?.isQueensideCastle()) return 'castle'
  if (move?.san.endsWith('+') || move?.san.endsWith('#')) return 'check'
  return move?.captured ? 'capture' : 'move'
}

export function sound(event: SoundEvent) {
  const { sounds, volume, look } = useLab.getState().settings[0]
  const level = volume * (look.soundLevels[event] ?? 100) / 100
  if (!sounds || !level) return
  try {
    const ctx = audio ??= new AudioContext()
    void ctx.resume().then(() => {
      notes[event].forEach((frequency, i) => {
        const oscillator = ctx.createOscillator()
        const gain = ctx.createGain()
        const time = ctx.currentTime + i * 0.068
        const wood = look.soundProfile === 'wood'
        oscillator.type = look.soundProfile === 'digital' ? 'sine' : 'triangle'
        oscillator.frequency.setValueAtTime(frequency * (wood ? 0.68 : 1), time)
        oscillator.frequency.exponentialRampToValueAtTime(frequency * (wood ? 0.33 : 0.82), time + 0.065)
        gain.gain.setValueAtTime(0.001, time)
        gain.gain.linearRampToValueAtTime(level / 670, time + 0.008)
        gain.gain.exponentialRampToValueAtTime(0.001, time + 0.12)
        oscillator.connect(gain).connect(ctx.destination)
        oscillator.start(time)
        oscillator.stop(time + 0.13)
        oscillator.onended = () => { oscillator.disconnect(); gain.disconnect() }
      })
    }).catch(() => undefined)
  } catch { /* Audio hardware can be unavailable. */ }
}

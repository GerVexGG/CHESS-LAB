export const themes = ['Midnight', 'Obsidian', 'Aurora', 'Emerald', 'Ivory', 'Custom'] as const
export const pieceSets = ['classic', 'modern', 'neo', 'royal', 'minimal'] as const
export const boardThemes = [
  ['Walnut', '#e7c8a0', '#875a44'], ['Ivory', '#f2e6cc', '#ae8b68'],
  ['Midnight', '#cbd4df', '#50627c'], ['Emerald', '#e0e2d1', '#397269'],
  ['Slate', '#d6d9dc', '#637b8b'], ['Obsidian', '#bbbcc2', '#3a3d49'],
] as const
export const soundEvents = {
  move: 'Ход', capture: 'Взятие', check: 'Шах', castle: 'Рокировка', promotion: 'Превращение',
  start: 'Начало партии', end: 'Окончание и ничья', win: 'Победа', loss: 'Поражение',
  correct: 'Задача решена', mistake: 'Ошибка в задаче',
} as const
export type SoundEvent = keyof typeof soundEvents
export type Appearance = {
  glow: number; opacity: number; blur: number; ambient: number; motion: number;
  scale: number; compact: boolean; background: string; surface: string;
  soundProfile: 'studio' | 'wood' | 'digital'; soundLevels: Partial<Record<SoundEvent, number>>;
  backdrop: 'static' | 'gradient' | 'animated' | 'custom'; wallpaper: string;
}
export const lookDefaults: Appearance = {
  glow: 60, opacity: 94, blur: 9, ambient: 70, motion: 100,
  scale: 100, compact: false, background: '#0d101a', surface: '#192233',
  soundProfile: 'studio', soundLevels: {},
  backdrop: 'gradient', wallpaper: '',
}

import type { Color } from 'chess.js'
import type { Game, GameConfig, PlayMode, ResourceLimits, Style } from './types'

export type OpponentCategory = 'beginner' | 'club' | 'human' | 'tactical' | 'positional' | 'aggressive' |
  'defensive' | 'unpredictable' | 'classic' | 'strong' | 'custom'
export type Adaptation = 'fixed' | 'soft' | 'progressive' | 'skill'
export type RepertoireRule = {
  mode: string; depth: number; antiRepeat: boolean; weights: Record<string, number>; additional?: string[];
}
export type StudyPhase = 'opening' | 'middle' | 'end'
export type SampleQuality = { count: number; averageLoss: number; blunders: number; averageAccuracy: number }
export type PlayerSample = {
  label: string; games: number; moves: number; byColor: Record<Color, number>;
  openings: Record<Color, { name: string; games: number }[]>; structure: { name: string; count: number }[];
  captures: number; exchanges: number; checks: number; development: number; clockSamples: number; averageSeconds?: number;
  phases: Record<StudyPhase, number>; quality?: Partial<Record<StudyPhase | 'advantage' | 'complex', SampleQuality>>;
  book: Record<string, { uci: string; count: number }[]>; style: Style;
}
export type OpponentPolicy = {
  id: string; name: string; auxiliary: string; human: boolean;
  adapt: Adaptation; focus: StudyPhase; concealed?: boolean; adjustment?: string;
  repertoire: Record<Color, RepertoireRule>; book?: PlayerSample['book'];
}
export type OpponentProfile = {
  id: string; name: string; category: OpponentCategory; config: GameConfig;
  policy: OpponentPolicy; sample?: PlayerSample; favorite: boolean; updated: number;
}
export type PolicyMove = { uci: string; rank: number; probability?: number }
export type ChoiceEvidence = {
  engine: string; source: 'engine' | 'style' | 'book' | 'human' | 'guard';
  model?: string; rank?: number; probability?: number; loss?: number; options?: number;
  styleFit?: number; evidence?: string[]; bookCount?: number;
  character?: string; auxiliary?: string; allowedLoss?: number; searchMs?: number; delayMs?: number;
  recovery?: string; considered?: { uci: string; score?: string; loss?: number; fit?: number; probability?: number }[];
  personalityMethod?: 'native' | 'multipv' | 'hybrid' | 'human' | 'fallback';
  baselineMove?: string | null;
}
export type CalibrationSample = {
  at: number; position: string; phase: StudyPhase; uci: string; wallMs: number; startupMs?: number;
  reused?: boolean; depth?: number; nodes?: number; nps?: number; bytes?: number; hash: number; threads: number;
  capture: boolean; exchange: boolean; forcing: boolean; good: boolean | null; loss?: number;
}
export type Calibration = {
  id: string; name: string; signature: string; samples: CalibrationSample[];
  model?: string; strength?: { min: number; max: number; unit: string }; error?: string;
  engineVersion?: string;
  progress?: { planned: number; completed: number };
}
export type TournamentMode = 'match' | 'round-robin' | 'reference' | 'character'
export type TournamentOptions = {
  mode: TournamentMode; participants: OpponentProfile[]; repeats: number; depth: number; timeMs: number;
  nodes: number; threads: number; hash: number; minutes: number; increment: number; parallel: number;
  openingBook: boolean; starts: 'standard' | 'varied'; maxPly: number;
  validation?: boolean;
}
export type TournamentRound = {
  id: string; white: string; black: string; fen: string;
  pair?: string; game?: Game; error?: string; elapsedMs?: number; failures?: number;
}
export type StrengthProfile = {
  participant: string; engine: string; version?: string; fingerprint?: string;
  config: GameConfig; syzygy?: string;
  limits?: ResourceLimits; tuning?: string; engineLimits?: { threads?: number; hash?: number };
}
export type TournamentGame = { id: string; tournamentId: string; game: Game; elapsedMs: number }
export type Tournament = {
  id: string; title: string; created: number; status: 'queued' | 'running' | 'paused' | 'stopped' | 'done';
  options: TournamentOptions; rounds: TournamentRound[]; strengthProfiles?: StrengthProfile[];
}
export type TrainingGame = {
  kind: 'odds' | 'swindle' | 'convert'; source?: string; startCp?: number; bestCp?: number;
  startClock?: Record<Color, number>;
  bestAt?: number; samples?: { ply: number; cp: number }[];
}
export type OpponentLaunch = { config: GameConfig; mode: PlayMode; fen?: string; clockBonus?: { color: Color; minutes: number }; training?: TrainingGame }

import type { Color } from 'chess.js'
import type { CoachProvider } from './coach-types'
import type { ChoiceEvidence, OpponentPolicy, TrainingGame } from './opponent-types'
import type { PersonalityWeights } from './personalities'
import type { Appearance, pieceSets, themes } from '../ui/appearance'

export type Route = 'home' | 'game' | 'analysis' | 'openings' | 'tactics' | 'endgames' | 'editor' | 'coach' | 'history' | 'stats' | 'settings' | 'import' | 'compare' | 'engines' | 'aiCoach' | 'opponents' | 'training' | 'review'
export type EngineId = string
export type UciValue = string | boolean | number
export type UciOption = { name: string; kind: 'check' | 'spin' | 'combo' | 'string' | 'button'; default?: string | null; min?: number | null; max?: number | null; choices: string[] }
export type EngineIdentity = { name: string; author: string; options: UciOption[] }
export type EngineEntry = {
  id: EngineId; name: string; adapter: 'uci' | 'maia' | 'leela' | 'maia3'; exe?: string | null; weights?: string | null;
  options: Record<string, UciValue>; disabled: boolean; removed?: boolean;
  threadLimit?: number; hashLimit?: number;
  oneShot?: boolean;
  category?: string; version?: string; license?: string; source?: string; bytes?: number; favorite?: boolean; startupMs?: number;
  managed?: boolean; qualified?: boolean; protocolOptions?: string[];
  verificationFingerprint?: string;
  versions?: Pick<EngineEntry, 'version' | 'name' | 'exe' | 'weights' | 'bytes' | 'source' | 'qualified' | 'protocolOptions' | 'startupMs'>[];
  calibratedStrength?: { min: number; max: number; unit: string };
  diagnostic?: { at: number; error?: string; identity?: EngineIdentity; moves?: string[]; fingerprint?: string; invalidated?: string };
}
export type ResourceLimits = { threads: number; memory: number; parallel: number; idleSeconds: number }
export type LlmSettings = {
  url: string; model: string; quickModel: string; deepModel: string; timeout: number; keepAlive: number;
  context: number; tokens: number; temperature: number; thinking: boolean; showThinking: boolean; toolCalling: boolean;
  priority: 'game' | 'coach' | 'balanced' | 'economy';
  provider: CoachProvider; hybridAutomation: boolean;
}
export type BookVisit = { id: string; times: number; moves: Record<string, number> }
export type Style = { aggression: number; exchange: number; sacrifice: number; openness: number; risk: number; mistakes: number; speed: number }
export type Pace = { mode: 'instant' | 'fast' | 'human' | 'measured' | 'custom'; min?: number; max?: number }
export type EngineFailure = { id: string; gameId: string; ply: number; at: number; engine: string; version?: string;
  reason: string; recovery: string; task?: { stage: string; pid?: number; elapsedMs: number; timeoutMs?: number };
  log?: { direction: string; message: string }[] }
export type GameConfig = {
  player: Color; engine: EngineId; elo: number; depth: number; think: number; threads: number; hash: number;
  minutes: number; increment: number; profile: string; style: Style; max: boolean; repertoire: string; blackEngine?: EngineId;
  openingId?: string; startWithOpening?: boolean; bookGuard?: number; diversity?: number; maxLoss?: number;
  policy?: 'strong' | 'balanced' | 'random' | 'rare' | 'anti' | 'risk'; timePolicy?: 'fixed' | 'clock'
  nativeOptions?: Record<string, UciValue>; blackNativeOptions?: Record<string, UciValue>;
  engineName?: string; blackEngineName?: string;
  humanGuard?: boolean;
  opponent?: OpponentPolicy; nodeLimit?: number;
  personality?: PersonalityWeights; pace?: Pace; difficulty?: number; ultimate?: 'fast' | 'balanced' | 'deep' | 'unlimited';
  targetElo?: number;
  freezeOnFailure?: boolean;
}
export type OpponentPreset = { id: string; name: string; config: GameConfig; mode: PlayMode }
export type Clock = Record<Color, number>
export type PlayMode = 'versus' | 'manual' | 'engines'
export type MoveSource = 'player' | 'engine' | 'override' | 'expedited' | 'book'
export type Ply = { uci: string; spent: number; clock: Clock; source?: MoveSource; decision?: ChoiceEvidence }
export type AnalysisBranch = { id: string; parent: string; at: number; moves: string[]; label: string }
export type PgnNote = { branch: string; ply: number; comments: string[]; nags: string[]; clock?: string }
export type AnalysisDocument = { fen: string; moves: string[]; gameId?: string; at?: number; branches?: AnalysisBranch[]; branch?: string; depth?: number; count?: number; live?: boolean; report?: Review; flip?: boolean; annotations?: PgnNote[] }
export type GameTab = { id: string; kind: 'game'; title: string; gameId: string }
export type AnalysisTab = { id: string; kind: 'analysis'; title: string; document: AnalysisDocument }
export type DeskTab = GameTab | AnalysisTab
export type Desk = { id: 'default'; tabs: DeskTab[]; closed: DeskTab[]; selected: string | null; recent: Route[] }
export type Game = {
  id: string; fen: string; plies: Ply[]; future: Ply[]; config: GameConfig; paused: boolean; anchor: number | null;
  clock: Clock; elapsed: number; turnElapsed?: number; created: number; updated: number; outcome?: { reason: string; winner?: Color };
  imported?: boolean; headers?: Record<string, string>; favorite: boolean; tags: string[]; notes: string
  title?: string; parent?: { id: string; ply: number }; mode?: PlayMode; manualTurn?: boolean; manualBoth?: boolean;
  unrated?: boolean; intervened?: boolean;
  guide?: Guide; panel?: boolean; viewPly?: number | null;
  training?: TrainingGame; opponentRevealed?: boolean; hintsUsed?: number; blackConfig?: GameConfig;
  technicalFailure?: string;
  bookState?: { kind: 'book' | 'out' | 'transposition' | 'engine'; name?: string };
  pgn?: { original: string; notes: PgnNote[]; branches: AnalysisBranch[] }
}
export type Guide = {
  enabled: boolean; best: boolean; candidates: boolean; arrows: boolean; attacked: boolean; undefended: boolean;
  blunder: boolean; material: boolean; evaluation: boolean; threats: boolean; explanation: boolean; preview: boolean; variations: boolean
}
export type Settings = {
  id: 'default'; name: string; avatar: string; accent: string; theme: 'dark' | 'graphite' | typeof themes[number]; light: string; dark: string;
  boardScale: number; panel: number; notation: boolean; last: boolean; legal: boolean; sounds: boolean; volume: number;
  animation: number; drag: boolean; sidebar: boolean; language: 'ru' | 'en'; syzygy: string; guide: Guide;
  keys: { fullscreen: string; flip: string; pause: string }; game: GameConfig; pieces: typeof pieceSets[number] | 'symbols' | 'custom'; showPanel: boolean; look: Appearance
  customBoard: string; customPieces: string;
  backgroundGames: boolean; concealThemes: boolean; pinnedPanels: boolean;
  limits: ResourceLimits; llm: LlmSettings;
}

export type CustomTheme = {
  id: string; name: string; kind: 'board' | 'pieces' | 'full'; createdAt: number;
  board?: { full?: string; light?: string; dark?: string };
  pieces?: Record<string, string>;
  preview?: string;
  author?: string; version?: string;
}
export type Puzzle = { id: string; fen: string; moves: string[]; rating: number; themes: string[] }
export type Attempt = { id: string; puzzleId: string; at: number; success: boolean; hinted: boolean; seconds: number; rating: number; themes: string[] }
export type Opening = { id: string; name: string; eco: string; moves: string[]; key: string; custom?: boolean }
export type OpeningProgress = { id: string; favorite: boolean; repertoire: boolean; stage: number; due: number; successes: number; failures: number }
export type Position = { id: string; fen: string; name: string; at: number }
export type EndgameResult = { id: string; lesson: string; at: number; success: boolean }
export type EngineLine = { depth: number; centipawns: number | null; mate: number | null; pv: string[] }
export type EngineResult = { bestMove: string | null; lines: EngineLine[]; identity?: EngineIdentity; pid?: number; reused?: boolean; startupMs?: number;
  policy?: { uci: string; probability: number }[]; nodes?: number; nps?: number; memoryBytes?: number; recovered?: boolean;
  tbHits?: number; personalityApplied?: boolean }
export type Label = 'Лучший ход' | 'Отличный ход' | 'Хороший ход' | 'Неточность' | 'Ошибка' | 'Грубая ошибка'
export type MoveReview = {
  ply: number; fen: string; move: string; san: string; color: Color; loss: number; label: Label;
  best: string; score: number; mate: number | null; accuracy: number; phase: 'opening' | 'middle' | 'end'; note: string;
  missedMate?: boolean; materialRisk?: boolean; bestLine?: string[]; bestScore?: number
}
export type Review = { id: string; at: number; depth: number; moves: MoveReview[] }

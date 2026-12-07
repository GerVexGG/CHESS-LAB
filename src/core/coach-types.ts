import type { Color } from 'chess.js'
import type { ChoiceEvidence } from './opponent-types'

export type CoachMode = 'quick' | 'deep' | 'guided' | 'analysis' | 'opening' | 'review'
export type CoachProvider = 'smart' | 'ai' | 'hybrid' | 'off'
export type CoachContext = {
  scope: string; label: string; start: string; moves: string[]; ply?: number; gameId?: string; openingId?: string;
  other?: { start: string; moves: string[]; label: string }; training?: { label: string; hidden: boolean; solution?: string[] };
  opponent?: { name: string; engine: string; profile: string; modelRating: number; book?: string; decision?: ChoiceEvidence };
}
export type Fact = {
  id: string; source: 'rules' | 'position' | 'heuristic' | 'stockfish' | 'maia3' | 'catalog' | 'archive' | 'exercise';
  position: string; statement: string; squares?: string[]; confidence?: 'approximate';
}
export type Candidate = {
  id: string; uci: string[]; san: string[]; score?: string; cp?: number; mate?: number | null; depth?: number;
  loss?: number; maiaRank?: number; maiaProbability?: number; naturalness?: string; styleFit?: number; source: 'stockfish' | 'exercise' | 'rule';
}
export type FactPacket = {
  fen: string; node: string; turn: Color; context: CoachContext; facts: Fact[]; candidates: Candidate[];
  legal: { san: string; uci: string }[]; hidden: boolean; warnings: string[];
}
export type CoachAnswer = {
  explanation: string; facts: Fact[]; candidates: Candidate[]; squares: string[]; warnings: string[];
  training: string[]; followUps: string[]; provider: 'model' | 'facts' | 'smart'; thinking?: string;
  figures?: string[]; arrows?: [string, string][];
}
export type CoachMessage = { id: string; role: 'user' | 'assistant'; text: string; context: CoachContext; at: number; answer?: CoachAnswer }
export type CoachChat = { id: string; title: string; scope: string; mode: CoachMode; messages: CoachMessage[]; pinned?: CoachContext }
export type CoachStage = 'analysis' | 'engine' | 'facts' | 'generating' | 'validating' | 'done' | 'error'

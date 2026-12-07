"""Expose the local Maia-3 policy as UCI info strings."""
import sys

import torch
from maia3.dataset import get_legal_moves_mask
from maia3.uci import Maia3UCIEngine, parse_args


class PolicyEngine(Maia3UCIEngine):
    @torch.inference_mode()
    def cmd_go(self, line):
        self.ensure_model_loaded()
        legal = get_legal_moves_mask(self.board, self.all_moves_dict)
        if self.board.is_game_over() or not bool(legal.any()):
            self.print_bestmove(None)
            return
        tokens = self._tokens_from_history(self.history).unsqueeze(0).to(self.cfg.device)
        elo = torch.tensor([self.self_elo], dtype=torch.long, device=self.cfg.device)
        other = torch.tensor([self.oppo_elo], dtype=torch.long, device=self.cfg.device)
        logits, _, _ = self.model(tokens, elo, other)
        policy = torch.softmax(logits[0].float().masked_fill(~legal.to(self.cfg.device), float("-inf")), dim=-1)
        moves = []
        for index in policy.argsort(descending=True).tolist()[:int(legal.sum().item())]:
            move = self._move_from_index(index)
            if move is not None:
                moves.append((move, float(policy[index])))
        for move, probability in moves:
            print(f"info string labpolicy {move.uci()} {probability:.10g}")
        self.print_bestmove(moves[0][0] if moves else None)


if __name__ == "__main__":
    torch.set_num_threads(1)
    PolicyEngine(parse_args(sys.argv[1:])).run()

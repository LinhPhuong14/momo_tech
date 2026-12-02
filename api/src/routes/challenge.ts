import { Router, type RequestHandler } from 'express';
import type { Repo } from '../data/types';
import { HttpError, userIdOf } from '../middleware/auth';
import { challengeAct, ChallengeError, challengeState } from '../services/challengeState';

/** Thử thách tuần (services/challengeState.ts): GET đọc trạng thái, POST accept / swap / skip khi đang được đề xuất. */
export function challengeRouter(repo: Repo, auth: RequestHandler): Router {
  const r = Router();

  r.get('/challenge', auth, async (_req, res) => {
    res.json(await challengeState(repo, userIdOf(res)));
  });
  for (const action of ['accept', 'swap', 'skip'] as const) {
    r.post(`/challenge/${action}`, auth, async (_req, res) => {
      try {
        res.json(await challengeAct(repo, userIdOf(res), action));
      } catch (err) {
        if (err instanceof ChallengeError) throw new HttpError(err.status, err.code, err.message);
        throw err;
      }
    });
  }

  return r;
}

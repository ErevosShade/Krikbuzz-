import { Router, Request, Response } from 'express';
import { answerMatchQuestion } from '../services/ai.js';

export const askRouter = Router();

askRouter.post('/:id/ask', async (req: Request, res: Response): Promise<void> => {
  const matchId = String(req.params.id);
  const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';

  if (!question) {
    res.status(400).json({ error: 'Question is required' });
    return;
  }

  try {
    const answer = await answerMatchQuestion(matchId, question);
    res.json({ answer });
  } catch (err) {
    console.error('Ask match error:', err);
    res.status(500).json({ error: 'Failed to answer match question' });
  }
});

import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { aiStatusFor, pauseAi, resumeAi } from '../services/aiAccess.js';
import { requeueUnreadDocuments } from '../services/documentFacts.js';

// Plan 43: a person's own AI state. Every answer is the status object; a refused resume is a 409 'ai_locked'.
const router = Router();
router.use(requireAuth);

router.get('/status', (req, res, next) => {
  try {
    res.json(aiStatusFor(req.user.id));
  } catch (error) {
    next(error);
  }
});

router.post('/pause', (req, res, next) => {
  try {
    res.json(pauseAi(req.user.id));
  } catch (error) {
    next(error);
  }
});

router.post('/resume', (req, res, next) => {
  try {
    const status = resumeAi(req.user.id);
    // Documents held while AI was off are read now, not at the next restart.
    requeueUnreadDocuments({ reader: req.user.id });
    res.json(status);
  } catch (error) {
    next(error);
  }
});

export default router;

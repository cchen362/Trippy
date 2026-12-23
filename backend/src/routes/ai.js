import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { aiStatusFor, pauseAi, previewLockWindows, resumeAi } from '../services/aiAccess.js';
import { requeueUnreadDocuments } from '../services/documentFacts.js';

// Plan 43: a person's own AI state. Every answer but the preview's is the status object; a refused resume is a 409 'ai_locked'.
const router = Router();
router.use(requireAuth);

router.get('/status', (req, res, next) => {
  try {
    res.json(aiStatusFor(req.user.id));
  } catch (error) {
    next(error);
  }
});

// D-43-15 (Plan 43): when AI would pause for a trip as it stands in an unsaved form. Saves nothing.
router.post('/preview', (req, res, next) => {
  try {
    res.json({ windows: previewLockWindows(req.user.id, req.body) });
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

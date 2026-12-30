import { Router } from 'express';
import { config } from '../config.js';
import { requireAuth } from '../middleware/auth.js';
import { SCOPE_LIST } from '../services/mcp/scopes.js';
import {
  createToken, listTokens, revokeToken, deleteToken,
} from '../services/integrationTokens.js';

const router = Router();

router.use(requireAuth);

// Plan 45 §2, rules 3 and 6: what the Integrations panel needs to connect a client. The address is MCP_PUBLIC_URL, the value the
// 401 is built from; null when the connector is off on this server.
router.get('/setup', (req, res) => {
  res.json({ address: config.mcpEnabled ? config.mcpPublicUrl : null, scopes: SCOPE_LIST });
});

// F-28-26: ?all=1 is honoured only for admins — a non-admin's ?all=1 is silently
// ignored rather than rejected, so the same request shape works whether or not
// the caller happens to be an admin.
router.get('/tokens', (req, res, next) => {
  try {
    const all = req.query.all === '1' && Boolean(req.user.is_admin);
    res.json({ tokens: listTokens(req.user.id, { all }) });
  } catch (error) {
    next(error);
  }
});

router.post('/tokens', (req, res, next) => {
  try {
    const { name, scopes, expiresInDays } = req.body;
    const result = createToken(req.user.id, { name, scopes, expiresInDays });
    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
});

router.post('/tokens/:id/revoke', (req, res, next) => {
  try {
    const record = revokeToken(req.user.id, req.params.id, { isAdmin: Boolean(req.user.is_admin) });
    res.json({ token: record });
  } catch (error) {
    next(error);
  }
});

// Plan 28 W5.6: DELETE now means hard delete (it previously meant revoke —
// revoke moved to POST .../revoke above). Frontend and backend deploy
// together, so nothing external calls the old DELETE-means-revoke shape.
router.delete('/tokens/:id', (req, res, next) => {
  try {
    const record = deleteToken(req.user.id, req.params.id, { isAdmin: Boolean(req.user.is_admin) });
    res.json({ token: record });
  } catch (error) {
    next(error);
  }
});

export default router;

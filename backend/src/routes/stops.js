import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requireDayAccess } from '../middleware/tripAccess.js';
import { backfillTripPhotos, createStop, reorderStops, removeStopFromPlan, updateStop } from '../services/stops.js';

const router = Router();

router.use(requireAuth);

router.post('/days/:dayId/stops', requireDayAccess, (req, res, next) => {
  createStop(req.user.id, req.params.dayId, req.body)
    .then((stop) => res.status(201).json({ stop }))
    .catch(next);
});

router.post('/days/:dayId/stops/reorder', requireDayAccess, (req, res, next) => {
  try {
    const orderedStopIds = Array.isArray(req.body.orderedStopIds) ? req.body.orderedStopIds : [];
    const stops = reorderStops(req.user.id, req.params.dayId, orderedStopIds);
    res.json({ stops });
  } catch (error) {
    next(error);
  }
});

router.patch('/stops/:stopId', (req, res, next) => {
  updateStop(req.user.id, req.params.stopId, req.body)
    .then((stop) => res.json({ stop }))
    .catch(next);
});

router.delete('/stops/:stopId', (req, res, next) => {
  removeStopFromPlan(req.user.id, req.params.stopId)
    .then((result) => res.json(result))
    .catch(next);
});

router.post('/trips/:tripId/refresh-photos', (req, res, next) => {
  backfillTripPhotos(req.user.id, req.params.tripId)
    .then((ids) => res.json({ updated: ids.length }))
    .catch(next);
});

export default router;

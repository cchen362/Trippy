import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requireTripAccess } from '../middleware/tripAccess.js';
import { listSavedPlaces, savePlace, removeSavedPlace } from '../services/savedPlaces.js';
import { canonicalGeoKey } from '../utils/geoIdentity.js';

const router = Router();

router.use(requireAuth);

const badRequest = (message) => Object.assign(new Error(message), { status: 400 });

router.get('/:tripId/saved-places', requireTripAccess, (req, res, next) => {
  try {
    const { city, countryCode } = req.query;
    if (city !== undefined && (typeof city !== 'string' || !canonicalGeoKey(city))) {
      throw badRequest('city must be a place name');
    }
    if (countryCode !== undefined) {
      if (typeof countryCode !== 'string' || !/^[A-Z]{2}$/.test(countryCode)) {
        throw badRequest('countryCode must be a 2-letter uppercase code');
      }
      if (city === undefined) throw badRequest('countryCode needs a city');
    }
    res.json({ places: listSavedPlaces(req.params.tripId, req.user.id, { city, countryCode }) });
  } catch (err) {
    next(err);
  }
});

router.post('/:tripId/saved-places', requireTripAccess, (req, res, next) => {
  try {
    const placeId = req.body?.placeId;
    if (!Number.isInteger(placeId) || placeId <= 0) {
      throw badRequest('placeId must be a positive integer');
    }
    const { entry, created } = savePlace(req.params.tripId, req.user.id, placeId);
    res.status(created ? 201 : 200).json(entry);
  } catch (err) {
    next(err);
  }
});

router.delete('/:tripId/saved-places/:savedId', requireTripAccess, (req, res, next) => {
  try {
    res.json(removeSavedPlace(req.params.tripId, req.user.id, req.params.savedId));
  } catch (err) {
    next(err);
  }
});

export default router;

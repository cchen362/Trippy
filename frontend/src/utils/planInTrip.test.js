import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as backend from '../../../backend/src/services/planInTripRules.js';
import * as frontend from './planInTrip.js';

// The review and the save work out the same things apart from each other, so they must be the same rules (Plan 47 W5).
describe('planInTrip mirrors the backend', () => {
  it('is the same code, imports aside', () => {
    const body = (path) => {
      const text = readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
      return text.slice(text.indexOf('const JOURNEY_TYPES'));
    };
    expect(body('./planInTrip.js')).toBe(body('../../../backend/src/services/planInTripRules.js'));
    expect(Object.keys(frontend).sort()).toEqual(Object.keys(backend).sort());
  });

  it('answers the same through the imports each side has', () => {
    const days = [{ date: '2099-05-12', stops: [{ id: 's1', title: 'Café São Bento', time: '09:00' }, { id: 's2', title: '故宫博物院', time: null }] }];
    const hotel = { type: 'hotel', title: 'Casa Azul', confirmationRef: null, startDatetime: null, endDatetime: null, plan: { startDay: 1, endDay: 3 } };
    const held = [{ id: 'h', type: 'hotel', title: 'casa azul', confirmationRef: 'DEMO01', startDatetime: '2099-05-13T15:00:00', endDatetime: '2099-05-14T11:00:00' }];
    for (const name of ['café são bento', '故宫博物院', 'Old Town']) {
      expect(frontend.heldPlace(days, '2099-05-12', { name, title: name })).toEqual(backend.heldPlace(days, '2099-05-12', { name, title: name }));
    }
    for (const start of ['2099-05-12', '2099-05-14', '']) {
      expect(frontend.heldBooking(held, hotel, start)).toEqual(backend.heldBooking(held, hotel, start));
    }
    expect(frontend.heldBooking(held, hotel, '2099-05-12').reason).toBe('stay');
  });
});

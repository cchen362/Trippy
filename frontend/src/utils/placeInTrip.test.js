import { describe, expect, it } from 'vitest';
import { daysHoldingPlace } from './placeInTrip.js';

const day = (id, resolvedCity, ...titles) => ({ id, resolvedCity, stops: titles.map((title) => ({ title })) });
const ids = (days) => days.map((d) => d.id);

describe('daysHoldingPlace', () => {
  it("finds a stop on a day of the place's city", () => {
    expect(ids(daysHoldingPlace([day('d1', 'Kyoto', 'Nishiki Market')], 'Nishiki Market'))).toEqual(['d1']);
  });

  it('finds a stop on a day of another city, in trip order, each day once', () => {
    const days = [day('d1', 'Osaka', 'Nishiki Market', 'Nishiki Market'), day('d2', 'Kyoto'), day('d3', 'Kyoto', 'Nishiki Market')];
    expect(ids(daysHoldingPlace(days, 'Nishiki Market'))).toEqual(['d1', 'd3']);
  });

  it('does not match a different name', () => {
    expect(daysHoldingPlace([day('d1', 'Kyoto', 'Nijo Castle')], 'Nishiki Market')).toEqual([]);
  });

  it('matches the same name written with other punctuation and case', () => {
    expect(ids(daysHoldingPlace([day('d1', 'Kyoto', 'kiyomizu-dera!')], 'Kiyomizu Dera'))).toEqual(['d1']);
  });

  it('tolerates missing days and stops', () => {
    expect(daysHoldingPlace(null, 'Nishiki Market')).toEqual([]);
    expect(daysHoldingPlace([null, { id: 'd1' }, { id: 'd2', stops: [null] }], 'Nishiki Market')).toEqual([]);
  });
});

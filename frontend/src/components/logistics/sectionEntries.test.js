import { describe, expect, it } from 'vitest';
import { sectionEntries } from './sectionEntries.js';
import {
  EK355, EK007, OUT_JOURNEY, EK010, EK352, BACK_JOURNEY, LOWCOST_A,
} from './londonFixtures.js';

const byId = (list) => Object.fromEntries(list.map((b) => [b.id, b]));

describe('sectionEntries', () => {
  it('draws a two-leg journey once, at its first leg, and keeps the other cards in order', () => {
    const list = [EK355, EK007, EK010, EK352, LOWCOST_A];
    const entries = sectionEntries(list, [OUT_JOURNEY, BACK_JOURNEY], byId(list));
    expect(entries.map((e) => e.kind)).toEqual(['journey', 'journey', 'single']);
    expect(entries[0].legs.map((l) => l.id)).toEqual(['ek355', 'ek007']);
    expect(entries[2].booking.id).toBe('ak706');
  });

  it('gives a one-leg journey a single card carrying its flight time', () => {
    const one = { id: 'ak706', type: 'flight', legIds: ['ak706'], legs: [{ id: 'ak706', minutes: 65 }], layovers: [] };
    const entries = sectionEntries([LOWCOST_A], [one], byId([LOWCOST_A]));
    expect(entries).toEqual([{ kind: 'single', key: 'ak706', booking: LOWCOST_A, minutes: 65 }]);
  });

  it('never hides a booking when the journey list is empty or names a missing leg', () => {
    const list = [EK355, EK007];
    expect(sectionEntries(list, [], byId(list)).map((e) => e.kind)).toEqual(['single', 'single']);
    const stale = sectionEntries([EK355], [OUT_JOURNEY], byId([EK355]));
    expect(stale.map((e) => e.kind)).toEqual(['single']);
  });

  it('leaves a leg with no known flight time without minutes', () => {
    const journey = { ...OUT_JOURNEY, legIds: ['ek355'], legs: [{ id: 'ek355', minutes: null }] };
    expect(sectionEntries([EK355], [journey], byId([EK355]))[0].minutes).toBeUndefined();
  });
});

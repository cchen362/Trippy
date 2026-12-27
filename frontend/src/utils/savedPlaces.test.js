import { describe, expect, it } from 'vitest';
import {
  SAVED_TAB_KEY, placeFromSave, savedLook, saversLabel, savesForCity, savesWaitingForDay, stopFromSave,
} from './savedPlaces.js';
import { stopFromPlace } from './stopFromPlace.js';

const entry = (name, { cityKey = 'kyoto', cityName = 'Kyoto', countryCode = 'JP', savedBy = [] } = {}) => ({
  key: `${cityKey}|${countryCode}|${name}`,
  cityKey,
  cityName,
  countryCode,
  place: { id: 1, name, description: 'd', whyGo: 'Go early.', aliases: [], provenance: 'pending' },
  savedBy,
});
const you = { userId: 'u1', displayName: 'Alex', isYou: true, savedId: 's1' };
const sam = { userId: 'u2', displayName: 'Sam', isYou: false };
const priya = { userId: 'u3', displayName: 'Priya', isYou: false };

describe('savesForCity', () => {
  const list = [
    entry('A'),
    entry('B', { cityKey: 'saopaulo', countryCode: 'BR' }),
    entry('C', { countryCode: 'US' }),
    entry('D'),
  ];
  const names = (found) => found.map((e) => e.place.name);

  it('matches the city key, keeps the order, and every country when none is given', () => {
    expect(names(savesForCity(list, 'Kyoto', null))).toEqual(['A', 'C', 'D']);
  });

  it('separates two cities of one name by country', () => {
    expect(names(savesForCity(list, 'Kyoto', 'JP'))).toEqual(['A', 'D']);
  });

  it('folds diacritics and spacing', () => {
    expect(names(savesForCity(list, 'São Paulo', 'BR'))).toEqual(['B']);
  });

  it('gives nothing for no entries or a blank city', () => {
    expect(savesForCity(null, 'Kyoto', 'JP')).toEqual([]);
    expect(savesForCity(list, '  ', null)).toEqual([]);
    expect(savesForCity(list, undefined, null)).toEqual([]);
  });
});

describe('savesWaitingForDay', () => {
  const list = [entry('A'), entry('B'), entry('C', { cityKey: 'osaka' })];
  const day = { id: 'd1', resolvedCity: 'Kyoto', resolvedCountry: 'JP', stops: [] };

  it("is the day's city, less what is on any day of the trip", () => {
    const days = [day, { id: 'd2', resolvedCity: 'Osaka', stops: [{ title: 'A' }] }];
    expect(savesWaitingForDay(list, day, days).map((e) => e.place.name)).toEqual(['B']);
  });

  it('reads the seeded city when none is resolved, and gives nothing without a day', () => {
    expect(savesWaitingForDay(list, { city: 'Osaka' }, []).map((e) => e.place.name)).toEqual(['C']);
    expect(savesWaitingForDay(list, null, [])).toEqual([]);
  });
});

describe('saversLabel', () => {
  it.each([
    [[], ''],
    [undefined, ''],
    [[you], 'You'],
    [[sam], 'Sam'],
    [[sam, you], 'You and Sam'],
    [[sam, priya], 'Sam and Priya'],
    [[sam, priya, you], 'You and 2 others'],
    [[sam, priya, { displayName: 'Jo' }], 'Sam and 2 others'],
  ])('%j reads "%s"', (savedBy, label) => {
    expect(saversLabel(savedBy)).toBe(label);
  });
});

describe('savedLook', () => {
  it.each([
    [undefined, undefined, 'none'],
    [{ savedBy: [] }, undefined, 'none'],
    [{ savedBy: [sam] }, undefined, 'others'],
    [{ savedBy: [sam, you] }, undefined, 'mine'],
    [undefined, 'saving', 'mine'],
    [{ savedBy: [sam] }, 'saving', 'mine'],
    [{ savedBy: [you, sam] }, 'removing', 'others'],
    [{ savedBy: [you] }, 'removing', 'none'],
    [undefined, 'removing', 'none'],
  ])('%j while %s is %s', (held, pending, look) => {
    expect(savedLook(held, pending)).toBe(look);
  });
});

describe('a save as a card and as a stop', () => {
  it("reads like a Discovery card and keeps the save", () => {
    const held = entry('A');
    expect(placeFromSave(held)).toEqual({ ...held.place, whyItFits: 'Go early.', save: held });
  });

  it("takes the stop's city and country from the save", () => {
    const held = entry('A');
    expect(stopFromSave(held)).toEqual(stopFromPlace(held.place, { city: 'Kyoto', country: 'JP' }));
    expect(stopFromSave(entry('A', { countryCode: '' })).locationCountry).toBeNull();
  });

  it('names the Saved tab', () => {
    expect(SAVED_TAB_KEY).toBe('_saved');
  });
});

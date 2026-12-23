import { describe, expect, it } from 'vitest';
import {
  accountLine, aiPausedLine, aiResumeLabel, noCountryLine, questionBody, questionHeadline,
  shortDate, shortDateRange, tripWindows, windowsPhrase, windowsWithinAWeek,
} from './aiStatusText.js';
import { localIso } from './date.js';

const china = { tripId: 't1', tripTitle: 'Spring', startDate: '2027-06-08', endDate: '2027-06-17', place: 'China' };
const cuba = { tripId: 't2', tripTitle: 'Havana', startDate: '2027-03-02', endDate: '2027-03-02', place: 'Cuba' };
const paused = (place, extra) => ({ state: 'paused', reason: 'region', place, pausedSinceDate: '2027-06-08', ...extra });
const body = (since, outOf) => `AI has been paused since ${since}. Turn it back on only once you are out of ${outOf}.`;

describe('aiStatusText', () => {
  it('writes short dates and ranges', () => {
    expect(shortDate('2027-06-08')).toBe('8 Jun');
    expect(shortDateRange('2027-06-08', '2027-06-17')).toBe('8 – 17 Jun');
    expect(shortDateRange('2027-02-28', '2027-03-03')).toBe('28 Feb – 3 Mar');
    expect(shortDateRange('2027-03-02', '2027-03-02')).toBe('2 Mar');
    expect(shortDateRange('2026-06-28', '2027-06-02')).toBe('28 Jun – 2 Jun');
  });

  it('words each paused state and its way back', () => {
    const locked = { state: 'locked', reason: 'region', place: 'China', lockedUntilDate: '2027-06-18' };
    expect(aiPausedLine(locked)).toBe('AI is paused while you are in China. It can be turned back on from 18 Jun.');
    expect(aiPausedLine(paused('China'))).toBe('AI is paused until you have left China.');
    expect(aiPausedLine({ state: 'paused', reason: 'manual' })).toBe('You paused AI.');
    expect(aiResumeLabel(paused('China'))).toBe('I’ve left');
    expect(aiResumeLabel({ state: 'paused', reason: 'manual' })).toBe('Turn AI on');
    expect(questionHeadline(paused('Cuba'))).toBe('Have you left Cuba?');
  });

  it('names all of greater China when any part of it locked, and other places alone', () => {
    const greater = 'mainland China, Hong Kong and Macau';
    expect(questionBody(paused('China'))).toBe(body('8 Jun', greater));
    expect(questionBody(paused('Hong Kong'))).toBe(body('8 Jun', greater));
    expect(questionBody(paused('Cuba'))).toBe(body('8 Jun', 'Cuba'));
    expect(questionBody(paused('Russia and China'))).toBe(body('8 Jun', `Russia, ${greater}`));
  });

  it('falls back to the pause instant when there is no calendar date', () => {
    const pausedSince = '2027-03-02T12:00:00.000Z';
    const status = paused('Cuba', { pausedSinceDate: null, pausedSince });
    expect(questionBody(status)).toBe(body(shortDate(localIso(new Date(pausedSince))), 'Cuba'));
  });

  it('phrases windows, filters them by trip, and writes the account and no-country lines', () => {
    expect(windowsPhrase([china])).toBe('8 – 17 Jun for your days in China');
    expect(windowsPhrase([cuba, china])).toBe('2 Mar for your days in Cuba and 8 – 17 Jun for your days in China');
    expect(tripWindows({ upcoming: [china, cuba] }, 't2')).toEqual([cuba]);
    expect(tripWindows(null, 't2')).toEqual([]);
    expect(accountLine({ state: 'on', upcoming: [] })).toBe('AI is on.');
    expect(accountLine({ state: 'on', upcoming: [china, cuba] }))
      .toBe('AI is on. It pauses 8 – 17 Jun for your days in China.');
    expect(accountLine(paused('China'))).toBe('AI is paused until you have left China.');
    expect(noCountryLine([{ tripTitle: 'A' }])).toBe('A has no country, so Trippy cannot pause AI for it.');
    expect(noCountryLine([{ tripTitle: 'A' }, { tripTitle: 'B' }, { tripTitle: 'C' }]))
      .toBe('A, B and C have no country, so Trippy cannot pause AI for them.');
  });

  it('picks the windows that start within seven days', () => {
    const now = new Date('2027-06-01T00:00:00.000Z');
    const at = (start) => ({ start });
    const soon = at('2027-06-08T00:00:00.000Z');
    const upcoming = [at('2027-05-31T00:00:00.000Z'), soon, at('2027-06-08T00:00:01.000Z')];
    expect(windowsWithinAWeek({ upcoming }, now)).toEqual([soon]);
    expect(windowsWithinAWeek(null, now)).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';
import { buildShareDays, isStayStop } from './shareDay.js';
import { CHENGDU_SHARE, LONDON_SHARE } from './shareFixtures.js';

const shape = (entries) => entries.map((entry) => {
  if (entry.kind === 'line') return `line:${entry.line.kind}`;
  if (entry.kind === 'journey') return `journey:${entry.journey.id}`;
  return `${entry.kind}${entry.isStay ? ':stay' : ''}:${entry.stop.title}`;
});

describe('buildShareDays', () => {
  const london = buildShareDays(LONDON_SHARE);

  it('hosts each journey on its first leg and folds the rest (D-40-11)', () => {
    expect(shape(london[0].entries)).toEqual(['journey:ek355']);
    const all = london.flatMap((d) => d.entries);
    expect(all.some((e) => e.stop?.title === 'EK007' || e.stop?.title === 'EK352')).toBe(false);
  });

  it('draws the arrival where the landing leg sits, before the untimed hotel (F-42-33)', () => {
    const sunday = shape(london[1].entries);
    expect(sunday.slice(0, 3)).toEqual(['line:arrival', "place:stay:Citadines Apart'hotel Barbican London", 'place:Buckingham Palace & Victoria Memorial']);
    expect(sunday).toHaveLength(14);
  });

  it('gives an empty day no entries and the landing day its arrival', () => {
    expect(london[2].entries).toEqual([]);
    expect(shape(london[6].entries)).toEqual(['line:arrival']);
  });

  it('keeps a non-booking transit stop as transit text and same-day single legs as rows', () => {
    const [mon, tue] = buildShareDays(CHENGDU_SHARE);
    expect(shape(mon.entries)).toEqual([
      'journey:sq842', 'place:stay:Waldorf Astoria Chengdu', "place:People's Park (Renmin Gongyuan)", 'transit:Car to the hotel',
    ]);
    expect(shape(tue.entries)[0]).toBe('journey:g8613');
  });
});

describe('isStayStop', () => {
  const day = { date: '2027-01-24' };
  const stays = LONDON_SHARE.trip.stays;
  it('matches the stay by name and first night only', () => {
    expect(isStayStop({ title: "Citadines Apart'hotel Barbican London" }, day, stays)).toBe(true);
    expect(isStayStop({ title: "Citadines Apart'hotel Barbican London" }, { date: '2027-01-25' }, stays)).toBe(false);
    expect(isStayStop({ title: 'Other hotel' }, day, stays)).toBe(false);
  });
});

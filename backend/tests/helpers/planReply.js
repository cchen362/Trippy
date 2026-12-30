import { EventEmitter } from 'node:events';

// Invented answers of the whole-plan reader (Plan 47), in the two halves its schemas describe. Every value is made up.

export function planBooking(overrides = {}) {
  const { details = {}, ...rest } = overrides;
  return {
    type: 'hotel', title: 'Hotel Example', confirmationRef: null, bookingSource: null, startDatetime: null, endDatetime: null,
    origin: null, destination: null, terminalOrStation: null, originTz: null, destinationTz: null,
    details: Object.entries(details).map(([key, value]) => ({ key, value })),
    confidence: { overall: 'high' }, assumptions: [], sourceFiles: [1],
    startDay: '', endDay: '', startTime: '', endTime: '', assumed: 'no', assumedFrom: '',
    lodgingName: '', reserved: 'no',
    ...rest,
  };
}

export const planPlace = (name, overrides = {}) => ({
  name, title: name, type: 'explore', time: '', note: '', city: 'Lisbon', category: 'culture', photoQuery: `${name} exterior`, ...overrides,
});

export const planNight = (town, countryCode = 'PT', doneThere = '') => ({ town, city: town, countryCode, doneThere });
export const NO_NIGHT = Object.freeze({ town: '', city: '', countryCode: '', doneThere: '' });
export const planDay = (day, night, places, date = '') => ({ day: String(day), date, night, places });

// Three nights in two cities, with a day trip, a flight each way, a train between the cities and one place without a day.
export function lisbonHalves() {
  return {
    bookings: {
      summary: 'x', language: 'en',
      result: {
        kind: 'plan',
        trip: { title: 'Lisbon and Porto', startDate: '2099-05-12', endDate: '2099-05-15', dayCount: '4', destinations: [{ city: 'Lisbon', countryCode: 'PT' }, { city: 'Porto', countryCode: 'PT' }] },
        bookings: [
          planBooking({
            type: 'flight', title: 'TP 1359', confirmationRef: 'DEMO01', startDatetime: '2099-05-12T08:20', endDatetime: '2099-05-12T11:05',
            origin: 'LHR', destination: 'LIS', originTz: 'Europe/London', destinationTz: 'Europe/Lisbon', startDay: '1', endDay: '1',
            details: { carrierCode: 'TP', flightNumber: '1359', originCity: 'London', destinationCity: 'Lisbon', originCountryCode: 'GB', destinationCountryCode: 'PT' },
          }),
          planBooking({
            title: 'Hotel Example', lodgingName: 'Hotel Example', confirmationRef: 'DEMO02', startDatetime: '2099-05-12T15:00', endDatetime: '2099-05-14T11:00',
            destination: 'Hotel Example', startDay: '1', endDay: '3', details: { city: 'Lisbon', countryCode: 'PT' },
          }),
          planBooking({
            type: 'train', title: 'Train to Porto', startDatetime: '2099-05-14T13:09', endDatetime: '2099-05-14T16:00', origin: 'Lisbon', destination: 'Porto',
            startDay: '3', endDay: '3', details: { originCity: 'Lisbon', destinationCity: 'Porto', originCountryCode: 'PT', destinationCountryCode: 'PT' },
          }),
          // No named place to stay and nothing reserved: not a booking (D-47-13).
          planBooking({ title: 'Night in Porto', startDatetime: '2099-05-14T15:00', details: { city: 'Porto' }, startDay: '3', assumed: 'yes', assumedFrom: 'overnight Porto' }),
        ],
      },
    },
    places: {
      result: {
        kind: 'plan',
        days: [
          planDay(1, planNight('Lisbon'), [planPlace('Miradouro Example'), planPlace('Casa Example', { title: 'Dinner at Casa Example', type: 'food', time: '20:00', note: 'book ahead' })], '2099-05-12'),
          planDay(2, planNight('Lisbon'), [planPlace('Palace Example', { city: 'Sintra' })], '2099-05-13'),
          planDay(3, planNight('Porto'), [planPlace('Museum Example'), planPlace('Porto', { city: 'Porto' }), planPlace('Bridge Example', { city: 'Porto' })], '2099-05-14'),
          planDay(4, NO_NIGHT, [planPlace('Market Example', { city: 'Porto', type: 'food' })], '2099-05-15'),
          planDay('', NO_NIGHT, [planPlace('LX Example')]),
        ],
      },
    },
  };
}

const message = (value, { stopReason = 'end_turn' } = {}) => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
  stop_reason: stopReason, model: 'mock', usage: { input_tokens: 10, output_tokens: 5 },
});

export const isPlacesHalf = (request) => JSON.stringify(request.output_config.format.schema).includes('doneThere');

/**
 * A stand-in for client.messages.stream: answers each half with `halves.bookings` or `halves.places`, writing it out in three
 * pieces first. A half may be a function (attempt) => value, message or thrown error.
 */
export function planStream(halves) {
  const attempts = { bookings: 0, places: 0 };
  return (request, options) => {
    const part = isPlacesHalf(request) ? 'places' : 'bookings';
    attempts[part] += 1;
    const attempt = attempts[part];
    const stream = new EventEmitter();
    stream.finalMessage = async () => {
      await new Promise((resolve) => setImmediate(resolve));
      if (options?.signal?.aborted) throw new Error('aborted');
      const given = typeof halves[part] === 'function' ? await halves[part](attempt, options) : halves[part];
      const answer = given?.content ? given : message(given);
      const text = answer.content[0].text;
      const third = Math.ceil(text.length / 3);
      for (let end = third; end < text.length + third; end += third) stream.emit('text', text.slice(end - third, end), text.slice(0, end));
      return answer;
    };
    return stream;
  };
}

export { message as planMessage };

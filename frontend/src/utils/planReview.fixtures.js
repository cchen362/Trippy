// Invented plans for the review's tests, in the shape the read answers with.
const place = (ref, title, extra = {}) => ({
  ref, name: title, title, type: 'explore', time: '', note: '', city: 'Lisbon', category: 'sights', photoQuery: title, ...extra,
});

const booking = (type, title, plan, extra = {}) => ({
  type, title, confirmationRef: null, bookingSource: null, startDatetime: null, endDatetime: null, origin: null, destination: null,
  originTz: null, destinationTz: null, detailsJson: {}, confidence: { overall: 'high', fields: {} }, assumptions: [],
  plan: { startDay: null, endDay: null, startTime: '', endTime: '', assumed: false, assumedFrom: '', ...plan },
  ...extra,
});

const night = (city) => ({ town: city, city, countryCode: 'PT' });

export function datedPlan({ startDate = '2099-05-12' } = {}) {
  const at = (offset, time) => `2099-05-${12 + offset}T${time}:00`;
  return {
    isTravelRelated: true,
    summary: '3 days in Lisbon and Porto.',
    language: 'en',
    bookings: [
      booking('flight', 'TP 1359 Zurich to Lisbon', { startDay: 1, startTime: '07:20', endTime: '09:40' }, {
        confirmationRef: 'DEMO01', startDatetime: at(0, '07:20'), endDatetime: at(0, '09:40'),
      }),
      booking('hotel', 'Casa Azul', { startDay: 1, endDay: 3, assumed: true, assumedFrom: 'Day 1: check in at Casa Azul' }, {
        detailsJson: { city: 'Lisbon', countryCode: 'PT' }, assumptions: ['The nights are worked out.'],
      }),
      booking('train', 'Train to Sintra', { startDay: 2 }),
    ],
    plan: {
      kind: 'plan',
      trip: {
        title: 'Portugal in May',
        startDate,
        endDate: startDate ? '2099-05-14' : '',
        dayCount: 3,
        destinations: [{ city: 'Lisbon', countryCode: 'PT' }, { city: 'Porto', countryCode: 'PT' }],
      },
      days: [
        { day: 1, date: startDate, night: night('Lisbon'), places: [place('p1', 'Miradouro de Santa Luzia'), place('p2', 'Castle', { time: '19:30', note: 'At sunset' })] },
        { day: 2, date: '', night: night('Lisbon'), places: [place('p3', 'The blue wall')] },
        { day: 3, date: '', night: night('Porto'), places: [place('p4', 'Serralves', { city: 'Porto' })] },
      ],
      undated: [place('p5', 'LX Factory'), place('p6', 'Capela dos Ossos', { city: 'Évora' })],
    },
  };
}

export function bareList() {
  return {
    isTravelRelated: true,
    summary: '2 places in Taipei.',
    language: 'en',
    bookings: [],
    plan: {
      kind: 'plan',
      trip: { title: 'Taipei', startDate: '', endDate: '', dayCount: 0, destinations: [{ city: 'Taipei', countryCode: 'TW' }] },
      days: [],
      undated: [place('p1', 'Taipei 101', { city: 'Taipei' }), place('p2', 'Longshan Temple', { city: 'Taipei' })],
    },
  };
}

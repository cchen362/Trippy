// The London Business Trip as production holds it (Plan 40 F-40-1, after W1b): used by the W3 tests.
export const EK355 = {
  id: 'ek355', type: 'flight', title: 'EK 355', confirmationRef: 'DEMO01',
  origin: 'SIN - Singapore Changi', destination: 'DXB - Dubai',
  startDatetime: '2027-01-23T21:00', endDatetime: '2027-01-24T01:00',
  originTz: 'Asia/Singapore', destinationTz: 'Asia/Dubai', terminalOrStation: '1',
  airlineName: 'Emirates', documents: [], expenseSummary: { count: 0 },
  detailsJson: {
    carrierCode: 'EK', flightNumber: '355', airlineName: 'Emirates', aircraft: 'Airbus A380-800',
    seat: '23K', cabin: 'Business', fare: 'Flex', arrivalTerminal: '3',
    note: 'Transfer: Home to Changi confirmed, time pending verification',
  },
};
export const EK007 = {
  id: 'ek007', type: 'flight', title: 'EK007', confirmationRef: 'DEMO01',
  origin: 'DXB', destination: 'LHR',
  startDatetime: '2027-01-24T03:10', endDatetime: '2027-01-24T07:10',
  originTz: 'Asia/Dubai', destinationTz: 'Europe/London', terminalOrStation: null,
  airlineName: 'Emirates', documents: [], expenseSummary: { count: 0 },
  detailsJson: { carrierCode: 'EK', flightNumber: '007', aircraft: 'A380', seat: '23K', cabin: 'Business', fare: 'Flex' },
};
export const OUT_JOURNEY = {
  id: 'ek355', type: 'flight', legIds: ['ek355', 'ek007'], origin: 'SIN - Singapore Changi', destination: 'LHR',
  departsAt: EK355.startDatetime, arrivesAt: EK007.endDatetime, minutes: 1090,
  legs: [{ id: 'ek355', minutes: 480 }, { id: 'ek007', minutes: 480 }],
  layovers: [{ place: 'DXB - Dubai', minutes: 130 }],
};

export const EK010 = {
  id: 'ek010', type: 'flight', title: 'EK010', confirmationRef: 'DEMO01',
  origin: 'LGW', destination: 'DXB',
  startDatetime: '2027-01-28T20:25', endDatetime: '2027-01-29T07:20',
  originTz: 'Europe/London', destinationTz: 'Asia/Dubai', terminalOrStation: 'North',
  airlineName: 'Emirates', documents: [], expenseSummary: { count: 0 },
  detailsJson: { carrierCode: 'EK', flightNumber: '010', seat: '12K' },
};
export const EK352 = {
  id: 'ek352', type: 'flight', title: 'EK352', confirmationRef: 'DEMO01',
  origin: 'DXB', destination: 'SIN',
  startDatetime: '2027-01-29T10:05', endDatetime: '2027-01-29T21:45',
  originTz: 'Asia/Dubai', destinationTz: 'Asia/Singapore', terminalOrStation: null,
  airlineName: 'Emirates', documents: [], expenseSummary: { count: 0 },
  detailsJson: { carrierCode: 'EK', flightNumber: '352', aircraft: '777-300ER', seat: '10F', note: 'Transfer: Changi to home confirmed' },
};
export const BACK_JOURNEY = {
  id: 'ek010', type: 'flight', legIds: ['ek010', 'ek352'], origin: 'LGW', destination: 'SIN',
  departsAt: EK010.startDatetime, arrivesAt: EK352.endDatetime, minutes: 1040,
  legs: [{ id: 'ek010', minutes: 415 }, { id: 'ek352', minutes: 460 }],
  layovers: [{ place: 'DXB', minutes: 165 }],
};

export const CITADINES = {
  id: 'hotel1', type: 'hotel', title: "Citadines Apart'hotel Barbican London", confirmationRef: '00000SH000000',
  origin: null, destination: '7-21 Goswell Rd., Barbican, London EC1M 7AH, UK',
  startDatetime: '2027-01-24T09:30', endDatetime: '2027-01-28T11:00:00', originTz: 'Europe/London',
  documents: [], expenseSummary: { count: 0 },
  detailsJson: {
    roomType: 'Classic double, breakfast included',
    note: 'Standard published times; free cancellation before 24 Jan 00:00 London. Pay at hotel.',
    placeId: 'abc', lat: 51.5, lng: -0.1, adminAreas: { aal2: 'Greater London' }, formattedAddress: '7-21 Goswell Rd., Barbican, London EC1M 7AH, UK',
  },
};

// A bare low-cost two-leg journey: only durations, no airline, no terminals, no seats (D-40-5).
export const LOWCOST_A = {
  id: 'ak706', type: 'flight', title: 'AK 706', confirmationRef: 'XB7M3D', origin: 'SIN', destination: 'KUL',
  startDatetime: '2027-03-13T08:10', endDatetime: '2027-03-13T09:15', originTz: 'Asia/Singapore', destinationTz: 'Asia/Kuala_Lumpur',
  airlineName: null, documents: [], expenseSummary: { count: 0 }, detailsJson: {},
};
export const LOWCOST_B = {
  id: 'ak852', type: 'flight', title: 'AK 852', confirmationRef: 'XB7M3D', origin: 'KUL', destination: 'HKT',
  startDatetime: '2027-03-13T10:50', endDatetime: '2027-03-13T11:20', originTz: 'Asia/Kuala_Lumpur', destinationTz: 'Asia/Bangkok',
  airlineName: null, documents: [], expenseSummary: { count: 0 }, detailsJson: {},
};
export const LOWCOST_JOURNEY = {
  id: 'ak706', type: 'flight', legIds: ['ak706', 'ak852'], origin: 'SIN', destination: 'HKT',
  departsAt: LOWCOST_A.startDatetime, arrivesAt: LOWCOST_B.endDatetime, minutes: 250,
  legs: [{ id: 'ak706', minutes: 65 }, { id: 'ak852', minutes: 90 }],
  layovers: [{ place: 'KUL', minutes: 95 }],
};

// Plan 41 W2: the London trip's days as /detail serves them (a `timeZone` per day, Plan 41 section 3.5),
// with the stops the Today model is tested against. Each call returns fresh objects, so a test may tick a stop.
const londonStop = (dayId, id, sortOrder, extra) => ({
  id, dayId, bookingId: null, type: 'sight', time: null, title: id, note: '', duration: '', sortOrder,
  lat: null, lng: null, coordinateSystem: 'WGS84', countryCode: null,
  unsplashPhotoUrl: null, photoAttribution: null, doneAt: null, ...extra,
});

export function londonDays() {
  const day = (index, date, resolvedCity, resolvedCountry, timeZone, stops) => ({
    id: `d${index}`, date, dayIndex: index, resolvedCity, resolvedCountry, timeZone,
    stops: stops.map(([id, extra], order) => londonStop(`d${index}`, id, order, extra)),
  });
  return [
    day(0, '2027-01-23', 'Singapore', 'SG', 'Asia/Singapore', [
      ['car', { type: 'transit', time: '18:15', title: 'Car to Changi', note: 'Driver confirmed, pickup at the lobby.' }],
      ['s355', { type: 'flight', bookingId: 'ek355', time: '21:00', title: 'EK 355' }],
    ]),
    day(1, '2027-01-24', 'London', 'GB', 'Europe/London', [
      ['s007', { type: 'flight', bookingId: 'ek007', time: '03:10', title: 'EK007' }],
      ['shotel', { type: 'hotel', bookingId: 'hotel1', time: '09:30', title: CITADINES.title }],
      ['borough', { time: '13:00', title: 'Borough Market', note: 'Lunch, then walk the river.' }],
      ['tate', { title: 'Tate Modern' }],
      ['stjohn', { time: '19:30', title: 'St. JOHN Smithfield' }],
    ]),
    day(2, '2027-01-25', 'London', 'GB', 'Europe/London', [
      ['soane', { title: "Sir John Soane's Museum" }],
      ['hampstead', { title: 'Hampstead Heath' }],
    ]),
    day(3, '2027-01-26', 'London', 'GB', 'Europe/London', [
      ['workshop', { type: 'booked', time: '09:30', title: 'Client workshop', note: 'Level 31, ask for reception pass.', duration: '2 hours' }],
      ['british', { title: 'British Museum' }],
      ['daunt', { title: 'Daunt Books Marylebone' }],
      ['dishoom', { time: '19:00', title: "Dishoom King's Cross" }],
    ]),
    day(4, '2027-01-27', 'London', 'GB', 'Europe/London', []),
    day(5, '2027-01-28', 'London', 'GB', 'Europe/London', [
      ['columbia', { title: 'Columbia Road' }],
      ['s010', { type: 'flight', bookingId: 'ek010', time: '20:25', title: 'EK010' }],
    ]),
    day(6, '2027-01-29', 'Singapore', 'SG', 'Asia/Singapore', [
      ['s352', { type: 'flight', bookingId: 'ek352', time: '10:05', title: 'EK352' }],
    ]),
  ];
}
export const LONDON_DAYS = londonDays();

// The one fact the hotel's document holds (F-41-35 shape): a free-cancellation deadline in London time.
export const LONDON_FACTS = {
  hotel1: [{
    id: 'fact-cancel', kind: 'deadline', label: 'Free cancellation until', value: '24 Jan 00:00',
    at: '2027-01-24T00:00', tz: 'Europe/London',
  }],
};

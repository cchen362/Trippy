// Public share responses in the shape GET /api/share/:token sends (Plan 42 W2, PUBLIC_SHARE_FIELDS):
// legs carry only F-42-27, a hotel's stop has no time (D-42-3), a booking stop's note is null, and
// bookingId sits only on a flight/train/bus/ferry leg's stop. Used by the share page's tests.

const photo = (id) => ({
  unsplashPhotoUrl: `https://images.unsplash.com/photo-${id}?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w5MzMz${id}&ixlib=rb-4.1.0&q=80&w=1080`,
  photoAttribution: { photographer: `Photographer ${id}`, photographerUrl: `https://unsplash.com/@p${id}`, unsplashUrl: `https://unsplash.com/photos/${id}` },
});

const stop = (dayId, sortOrder, fields) => ({
  id: `${dayId}-s${sortOrder}`, dayId, bookingId: undefined, time: null, title: '', type: 'explore', note: null,
  lat: 51.5, lng: -0.12, coordinateSystem: 'wgs84', countryCode: 'GB', unsplashPhotoUrl: null, photoAttribution: null,
  estimatedCost: null, bestTime: null, duration: null, sortOrder, isFeatured: false,
  ...fields,
});

const day = (date, fields) => ({
  id: `d-${date}`, tripId: 'london', date, city: 'London', phase: null, hotel: null, theme: null, colorCode: null,
  dayIndex: 0, resolvedCity: 'London', resolvedCountry: 'GB', resolutionAnchor: null,
  mapConfig: { deepLinkProvider: 'google' }, stops: [], ...fields,
});

const LONDON_PLACES = [
  ['Buckingham Palace & Victoria Memorial', '10:00', '25 min'],
  ['St James’s Park — Blue Bridge', '10:25'],
  ['Mounted sentries at Horse Guards', '10:50'],
  ['Westminster Abbey & Parliament Square', '11:15', '25 min'],
  ['Westminster Bridge — Big Ben & Parliament', '11:40'],
  ['Queen’s Walk, County Hall & London Eye', '12:05'],
  ['Sunday roast — Duke of Sussex (provisional)', '12:45', '55 min'],
  ['Tower of London exterior & Tower Wharf', '14:15'],
  ['Tower Bridge — The Shard skyline', '14:40'],
  ['Potters Fields Park & More London', '15:00'],
  ['Millennium Bridge — St Paul’s at sunset', '16:00'],
  ['St Paul’s Cathedral exterior', '17:00'],
];

const sunday = 'd-2027-01-24';

export const LONDON_SHARE = {
  trip: {
    id: 'london', title: 'London Business Trip', destinations: ['London'], destinationCountries: ['GB'], scopes: [],
    startDate: '2027-01-23', endDate: '2027-01-29',
    destinationsGeo: [{ name: 'London', countryCode: 'GB', lat: 51.5, lng: -0.12, coordinateSystem: 'wgs84' }],
    stays: [{ name: "Citadines Apart'hotel Barbican London", firstNight: '2027-01-24', nights: 4 }],
  },
  days: [
    day('2027-01-23', { stops: [stop('d-2027-01-23', 0, { title: 'EK 355', type: 'transit', bookingId: 'ek355', time: '21:00', lat: 1.36, lng: 103.99, countryCode: 'SG' })] }),
    day('2027-01-24', {
      resolutionAnchor: 'Barbican',
      stops: [
        stop(sunday, 0, { title: 'EK007', type: 'transit', bookingId: 'ek007', time: '03:10', lat: 25.25, lng: 55.36, countryCode: 'AE' }),
        stop(sunday, 1, { title: "Citadines Apart'hotel Barbican London", type: 'hotel', ...photo('hotel') }),
        ...LONDON_PLACES.map(([title, time, duration], i) => stop(sunday, i + 2, {
          title, time, duration: duration || null, note: `Note for ${title}.`, ...photo(`p${i}`),
        })),
      ],
    }),
    day('2027-01-25'),
    day('2027-01-26'),
    day('2027-01-27'),
    day('2027-01-28', { stops: [stop('d-2027-01-28', 0, { title: 'EK010', type: 'transit', bookingId: 'ek010', time: '20:25', lat: 51.15, lng: -0.18 })] }),
    day('2027-01-29', {
      city: 'London', resolvedCity: 'Singapore', resolvedCountry: 'SG',
      stops: [stop('d-2027-01-29', 0, { title: 'EK352', type: 'transit', bookingId: 'ek352', time: '10:05', lat: 25.25, lng: 55.36, countryCode: 'AE' })],
    }),
  ],
  legs: [
    { id: 'ek355', type: 'flight', title: 'EK 355', origin: 'SIN - Singapore Changi', destination: 'DXB - Dubai', startDatetime: '2027-01-23T21:00', endDatetime: '2027-01-24T01:00', originTz: 'Asia/Singapore', destinationTz: 'Asia/Dubai', airlineName: 'Emirates', detailsJson: { carrierCode: 'EK', flightNumber: '355' } },
    { id: 'ek007', type: 'flight', title: 'EK007', origin: 'DXB', destination: 'LHR', startDatetime: '2027-01-24T03:10', endDatetime: '2027-01-24T07:10', originTz: 'Asia/Dubai', destinationTz: 'Europe/London', airlineName: 'Emirates', detailsJson: { carrierCode: 'EK', flightNumber: '007' } },
    { id: 'ek010', type: 'flight', title: 'EK010', origin: 'LGW', destination: 'DXB', startDatetime: '2027-01-28T20:25', endDatetime: '2027-01-29T07:20', originTz: 'Europe/London', destinationTz: 'Asia/Dubai', airlineName: 'Emirates', detailsJson: { carrierCode: 'EK', flightNumber: '010' } },
    { id: 'ek352', type: 'flight', title: 'EK352', origin: 'DXB', destination: 'SIN', startDatetime: '2027-01-29T10:05', endDatetime: '2027-01-29T21:45', originTz: 'Asia/Dubai', destinationTz: 'Asia/Singapore', airlineName: 'Emirates', detailsJson: { carrierCode: 'EK', flightNumber: '352' } },
  ],
  journeys: [
    { id: 'ek355', type: 'flight', legIds: ['ek355', 'ek007'], origin: 'SIN - Singapore Changi', destination: 'LHR', departsAt: '2027-01-23T21:00', arrivesAt: '2027-01-24T07:10', minutes: 1090, legs: [{ id: 'ek355', minutes: 480 }, { id: 'ek007', minutes: 480 }], layovers: [{ place: 'DXB - Dubai', minutes: 130 }] },
    { id: 'ek010', type: 'flight', legIds: ['ek010', 'ek352'], origin: 'LGW', destination: 'SIN', departsAt: '2027-01-28T20:25', arrivesAt: '2027-01-29T21:45', minutes: 1040, legs: [{ id: 'ek010', minutes: 415 }, { id: 'ek352', minutes: 460 }], layovers: [{ place: 'DXB', minutes: 165 }] },
  ],
};

// A Chengdu – Chongqing-shaped trip: single-leg flight and trains, three stays, a city revisited,
// untimed places, a non-booking transit stop.
const cd = (date, city, stops) => day(date, {
  tripId: 'cd', city, resolvedCity: city, resolvedCountry: 'CN', mapConfig: { deepLinkProvider: 'amap' },
  stops: stops.map((fields, i) => stop(`d-${date}`, i, { lat: 30.66, lng: 104.06, coordinateSystem: 'gcj02', countryCode: 'CN', ...fields })),
});

export const CHENGDU_SHARE = {
  trip: {
    id: 'cd', title: 'Chengdu - Chongqing', destinations: ['Chengdu', 'Chongqing'], destinationCountries: ['CN'], scopes: [],
    startDate: '2026-06-08', endDate: '2026-06-11',
    destinationsGeo: [
      { name: 'Chengdu', countryCode: 'CN', lat: 30.66, lng: 104.06, coordinateSystem: 'gcj02' },
      { name: 'Chongqing', countryCode: 'CN', lat: 29.56, lng: 106.55, coordinateSystem: 'gcj02' },
    ],
    stays: [
      { name: 'Waldorf Astoria Chengdu', firstNight: '2026-06-08', nights: 1 },
      { name: 'Regent Chongqing', firstNight: '2026-06-09', nights: 1 },
      { name: 'W Chengdu', firstNight: '2026-06-10', nights: 1 },
    ],
  },
  days: [
    cd('2026-06-08', 'Chengdu', [
      { title: 'SQ 842', type: 'transit', bookingId: 'sq842', time: '12:25', lat: 1.36, lng: 103.99, coordinateSystem: 'wgs84', countryCode: 'SG' },
      { title: 'Waldorf Astoria Chengdu', type: 'hotel', ...photo('waldorf') },
      { title: "People's Park (Renmin Gongyuan)", ...photo('park') },
      { title: 'Car to the hotel', type: 'transit', time: '18:00', note: 'Didi from the airport.' },
    ]),
    cd('2026-06-09', 'Chongqing', [
      { title: 'G8613 Chengdu East → Chongqing North', type: 'transit', bookingId: 'g8613', time: '11:18' },
      { title: 'Regent Chongqing', type: 'hotel' },
      { title: 'Luohan Temple (罗汉寺)', note: 'Quiet before noon.' },
      { title: "People's Liberation Monument" },
      { title: 'Jiefangbei Pedestrian Street Food Walk' },
      { title: 'Hongya Cave at Night', time: '20:30' },
    ]),
    cd('2026-06-10', 'Chengdu', [
      { title: 'G3360 Chongqing North → Chengdu East', type: 'transit', bookingId: 'g3360', time: '12:38' },
      { title: 'W Chengdu', type: 'hotel' },
    ]),
    cd('2026-06-11', 'Chengdu', []),
  ],
  legs: [
    { id: 'sq842', type: 'flight', title: 'SQ 842', origin: 'SIN - Singapore Changi', destination: 'TFU - Chengdu Tianfu', startDatetime: '2026-06-08T12:25', endDatetime: '2026-06-08T17:10', originTz: 'Asia/Singapore', destinationTz: 'Asia/Shanghai', airlineName: 'Singapore Airlines', detailsJson: { carrierCode: 'SQ', flightNumber: '842' } },
    { id: 'g8613', type: 'train', title: 'G8613 Chengdu East → Chongqing North', origin: 'Chengdu East', destination: 'Chongqing North', startDatetime: '2026-06-09T11:18', endDatetime: '2026-06-09T12:35', originTz: 'Asia/Shanghai', destinationTz: 'Asia/Shanghai', detailsJson: { trainNumber: 'G8613', originCity: 'Chengdu', destinationCity: 'Chongqing', originStation: 'Chengdu East', destinationStation: 'Chongqing North' } },
    { id: 'g3360', type: 'train', title: 'G3360 Chongqing North → Chengdu East', origin: 'Chongqing North', destination: 'Chengdu East', startDatetime: '2026-06-10T12:38', endDatetime: '2026-06-10T14:08', originTz: 'Asia/Shanghai', destinationTz: 'Asia/Shanghai', detailsJson: { trainNumber: 'G3360', originCity: 'Chongqing', destinationCity: 'Chengdu', originStation: 'Chongqing North', destinationStation: 'Chengdu East' } },
  ],
  journeys: [
    { id: 'sq842', type: 'flight', legIds: ['sq842'], origin: 'SIN - Singapore Changi', destination: 'TFU - Chengdu Tianfu', departsAt: '2026-06-08T12:25', arrivesAt: '2026-06-08T17:10', minutes: 225, legs: [{ id: 'sq842', minutes: 225 }], layovers: [] },
    { id: 'g8613', type: 'train', legIds: ['g8613'], origin: 'Chengdu East', destination: 'Chongqing North', departsAt: '2026-06-09T11:18', arrivesAt: '2026-06-09T12:35', minutes: 77, legs: [{ id: 'g8613', minutes: 77 }], layovers: [] },
    { id: 'g3360', type: 'train', legIds: ['g3360'], origin: 'Chongqing North', destination: 'Chengdu East', departsAt: '2026-06-10T12:38', arrivesAt: '2026-06-10T14:08', minutes: 90, legs: [{ id: 'g3360', minutes: 90 }], layovers: [] },
  ],
};

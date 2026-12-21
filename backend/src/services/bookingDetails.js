// D-40-8 (Plan 40): the one list of named booking details, per booking type. The MCP schema, the
// extraction schema, the booking mapper and the frontend read it; the frontend through its mirror
// `frontend/src/utils/bookingDetails.js`, which a test holds byte-for-byte equal to this list.
// This module imports nothing, so the frontend's drift test can import it directly.
//
// Every detail is an optional string stored under its key in `details_json` (D-40-9: `detailsJson`
// stays the one field). No detail is ever required, and a detail Trippy does not hold takes no space
// (D-40-5). A key that is in neither list below is stored and not shown; the MCP preview names it.
//
// `description` is the wording measured on the extraction eval in Plan 40 W0 (O-40-2) for the keys
// that were new there and for seatClass. The extraction schema sends it verbatim for those keys, so a
// change here changes the extraction request: the frozen-schema test fails until it is re-measured.
// D-40-18 (Plan 40): cabin holds the cabin only and fare the fare type or booking class; both re-measured.

export const BOOKING_DETAILS = Object.freeze({
  airlineName: Object.freeze({
    label: 'Airline',
    description: "Flight: the airline's name as printed (\"Emirates\").",
  }),
  carrierCode: Object.freeze({
    label: 'Airline code',
    description: 'Flight: the airline code only, the 2-character IATA code (KE, U2) or the 3-letter ICAO code.',
  }),
  flightNumber: Object.freeze({
    label: 'Flight number',
    description: 'Flight: the flight number only, as printed, without the airline code: for KE012 write 012.',
  }),
  operatedBy: Object.freeze({
    label: 'Operated by',
    description: 'Flight: the airline that operates the flight when it is not the airline that sold it, as printed.',
  }),
  arrivalTerminal: Object.freeze({
    label: 'Arrival terminal',
    description: 'Flight: the arrival terminal as printed ("3", "North"). The departure terminal goes in terminalOrStation.',
  }),
  cabin: Object.freeze({
    label: 'Cabin',
    description: 'Flight: the cabin only, as printed ("Economy", "Premium Economy", "Business", "First"). The fare type or booking class goes in fare.',
  }),
  fare: Object.freeze({
    label: 'Fare',
    description: 'Flight: the fare type or booking class as printed, without the cabin: for "Business Flex" write Flex, for "Economy (X)" write X.',
  }),
  seat: Object.freeze({
    label: 'Seat',
    description: 'Flight, train, bus or ferry: the seat as printed ("23K", "61").',
  }),
  aircraft: Object.freeze({
    label: 'Aircraft',
    description: 'Flight: the aircraft type as printed ("Airbus A380-800").',
  }),
  baggage: Object.freeze({
    label: 'Baggage',
    description: 'Flight: the baggage allowance as printed ("40 kg", "1 bag included").',
  }),
  ticketNumber: Object.freeze({
    label: 'Ticket number',
    description: 'The ticket number as printed.',
  }),
  loyaltyNumber: Object.freeze({
    label: 'Frequent flyer',
    description: "Flight: the traveller's frequent-flyer number as printed.",
  }),
  trainNumber: Object.freeze({
    label: 'Service number',
    description: 'Train, bus or ferry: the service number as printed ("G8501").',
  }),
  originStation: Object.freeze({
    label: 'From station',
    description: 'Train, bus or ferry: the departure station as printed.',
  }),
  destinationStation: Object.freeze({
    label: 'To station',
    description: 'Train, bus or ferry: the arrival station as printed.',
  }),
  seatClass: Object.freeze({
    label: 'Class',
    description: "Train, bus or ferry: the class as printed. A flight's cabin goes in cabin.",
  }),
  coach: Object.freeze({
    label: 'Coach',
    description: 'Train, bus or ferry: the coach or car as printed.',
  }),
  roomType: Object.freeze({
    label: 'Room',
    description: 'Hotel: the room type as printed ("Deluxe Double, city view").',
  }),
  board: Object.freeze({
    label: 'Meals',
    description: 'Hotel: the meal plan as printed ("Breakfast included").',
  }),
  phone: Object.freeze({
    label: 'Phone',
    description: "Hotel: the hotel's phone number as printed.",
  }),
  agentReference: Object.freeze({
    label: 'Agent reference',
    description: "A travel agent's own booking reference, separate from the airline's or hotel's confirmation.",
  }),
  note: Object.freeze({
    label: 'Note',
    description: 'Any type: free text for the traveller, shown with the booking.',
  }),
});

const TRANSIT_DETAILS = Object.freeze([
  'trainNumber', 'originStation', 'destinationStation', 'seatClass', 'coach', 'seat', 'ticketNumber',
  'agentReference', 'note',
]);

// The keys shown for each booking type, in display order (Plan 40 §3.1).
export const DETAIL_KEYS_BY_TYPE = Object.freeze({
  flight: Object.freeze([
    'airlineName', 'carrierCode', 'flightNumber', 'operatedBy', 'arrivalTerminal', 'cabin', 'fare', 'seat',
    'aircraft', 'baggage', 'ticketNumber', 'loyaltyNumber', 'agentReference', 'note',
  ]),
  train: TRANSIT_DETAILS,
  bus: TRANSIT_DETAILS,
  ferry: TRANSIT_DETAILS,
  hotel: Object.freeze(['roomType', 'board', 'phone', 'agentReference', 'note']),
  other: Object.freeze(['agentReference', 'note']),
});

// Keys Trippy writes and reads for itself (Plan 40 §3.1 and the W0 key census): Places fields, the
// city and country keys the geography ladder reads, the import and lookup provenance, the form's
// departure date, and the import reader's address and local-script name. They are stored, never
// shown as details, and never reported as unlisted.
export const TRIPPY_DETAIL_KEYS = Object.freeze([
  'placeId', 'place', 'placeText', 'suggestionName', 'displayName', 'formattedAddress',
  'lat', 'lng', 'locality', 'sublocality', 'adminAreas', 'tz',
  'city', 'countryCode', 'originCity', 'destinationCity', 'originCountryCode', 'destinationCountryCode',
  'importedFrom', 'provider', 'providerPayload', 'lookupStatus', 'departureDate',
  'address', 'localName',
]);

// D-40-9: the keys of `detailsJson` that are neither shown for this booking type nor Trippy's own,
// in the order given. They are stored as sent and not shown in the app.
export function unlistedDetailKeys(type, detailsJson) {
  if (!detailsJson || typeof detailsJson !== 'object') return [];
  const shown = DETAIL_KEYS_BY_TYPE[type] || DETAIL_KEYS_BY_TYPE.other;
  return Object.keys(detailsJson).filter((key) => !shown.includes(key) && !TRIPPY_DETAIL_KEYS.includes(key));
}

// The named details a booking holds, for its type, in display order: only non-empty strings (D-40-5).
export function namedDetailsOf(type, detailsJson) {
  const shown = DETAIL_KEYS_BY_TYPE[type] || DETAIL_KEYS_BY_TYPE.other;
  const out = {};
  for (const key of shown) {
    const value = detailsJson?.[key];
    if (typeof value === 'string' && value.trim() !== '') out[key] = value;
  }
  return out;
}

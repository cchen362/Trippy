import { readFileSync } from 'node:fs';

// IATA airport code → city name for major hubs.
// Used to derive a day's city from a flight booking without heuristic string parsing.
// Extend freely — entries here take priority over the formatted airport string.
// Exported (alongside CITY_ALIASES below) so utils/geoIdentity.js can build its
// known-city vocabulary from the same data without duplicating it.
export const IATA_CITY = {
  // China
  PEK: 'Beijing', PKX: 'Beijing',
  PVG: 'Shanghai', SHA: 'Shanghai',
  CTU: 'Chengdu',
  CKG: 'Chongqing',
  CAN: 'Guangzhou',
  SZX: 'Shenzhen',
  HGH: 'Hangzhou',
  XIY: "Xi'an",
  KMG: 'Kunming',
  WUH: 'Wuhan',
  CSX: 'Changsha',
  NKG: 'Nanjing',
  TFU: 'Chengdu',
  // Southeast Asia
  SIN: 'Singapore',
  BKK: 'Bangkok', DMK: 'Bangkok',
  KUL: 'Kuala Lumpur',
  CGK: 'Jakarta',
  HAN: 'Hanoi',
  SGN: 'Ho Chi Minh City',
  MNL: 'Manila',
  REP: 'Siem Reap',
  RGN: 'Yangon',
  VTE: 'Vientiane',
  // Malaysia
  IPH: 'Ipoh', PEN: 'Penang', LGK: 'Langkawi',
  JHB: 'Johor Bahru', BKI: 'Kota Kinabalu', KCH: 'Kuching',
  MKZ: 'Melaka', SZB: 'Kuala Lumpur',
  // Thailand (additional)
  HKT: 'Phuket', CNX: 'Chiang Mai', USM: 'Koh Samui', HDY: 'Hat Yai',
  // Vietnam (additional)
  DAD: 'Da Nang', HUI: 'Hue', CXR: 'Nha Trang', VCA: 'Can Tho',
  // Taiwan
  TPE: 'Taipei', TSA: 'Taipei',
  KHH: 'Kaohsiung',
  // Indonesia (additional)
  DPS: 'Bali', SUB: 'Surabaya', UPG: 'Makassar',
  // Philippines
  CEB: 'Cebu', DVO: 'Davao', ILO: 'Iloilo',
  PPS: 'Puerto Princesa', KLO: 'Kalibo', MPH: 'Caticlan',
  // Cambodia
  PNH: 'Phnom Penh',
  // Myanmar (additional)
  MDL: 'Mandalay',
  // Laos (additional)
  LPQ: 'Luang Prabang',
  // Japan
  NRT: 'Tokyo', TYO: 'Tokyo', HND: 'Tokyo',
  KIX: 'Osaka', ITM: 'Osaka',
  CTS: 'Sapporo',
  FUK: 'Fukuoka',
  OKA: 'Okinawa',
  NGO: 'Nagoya', KMJ: 'Kumamoto', KOJ: 'Kagoshima',
  // South Korea
  ICN: 'Seoul', GMP: 'Seoul',
  PUS: 'Busan',
  // India
  DEL: 'New Delhi',
  BOM: 'Mumbai',
  BLR: 'Bangalore',
  MAA: 'Chennai',
  CCU: 'Kolkata',
  HYD: 'Hyderabad',
  COK: 'Kochi', TRV: 'Thiruvananthapuram', AMD: 'Ahmedabad',
  // Europe
  LHR: 'London', LGW: 'London', STN: 'London', LTN: 'London', LCY: 'London',
  CDG: 'Paris', ORY: 'Paris',
  AMS: 'Amsterdam',
  FRA: 'Frankfurt',
  MUC: 'Munich',
  ZRH: 'Zurich',
  GVA: 'Geneva',
  FCO: 'Rome', CIA: 'Rome',
  MXP: 'Milan', LIN: 'Milan',
  BCN: 'Barcelona',
  MAD: 'Madrid',
  LIS: 'Lisbon',
  VIE: 'Vienna',
  BRU: 'Brussels',
  CPH: 'Copenhagen',
  OSL: 'Oslo',
  ARN: 'Stockholm',
  HEL: 'Helsinki',
  DUB: 'Dublin',
  PRG: 'Prague',
  BUD: 'Budapest',
  WAW: 'Warsaw',
  ATH: 'Athens',
  IST: 'Istanbul', SAW: 'Istanbul',
  // Middle East
  DXB: 'Dubai', DWC: 'Dubai',
  AUH: 'Abu Dhabi',
  DOH: 'Doha',
  AMM: 'Amman', BEY: 'Beirut',
  // Africa
  JNB: 'Johannesburg', CPT: 'Cape Town', CAI: 'Cairo',
  NBO: 'Nairobi', CMN: 'Casablanca', ADD: 'Addis Ababa',
  // Americas
  JFK: 'New York', LGA: 'New York', EWR: 'New York',
  LAX: 'Los Angeles',
  SFO: 'San Francisco',
  ORD: 'Chicago', MDW: 'Chicago',
  MIA: 'Miami',
  BOS: 'Boston',
  SEA: 'Seattle',
  YYZ: 'Toronto',
  YVR: 'Vancouver',
  MEX: 'Mexico City',
  GRU: 'São Paulo',
  GIG: 'Rio de Janeiro',
  EZE: 'Buenos Aires',
  BOG: 'Bogota', LIM: 'Lima', SCL: 'Santiago',
  // Oceania
  SYD: 'Sydney',
  MEL: 'Melbourne',
  BNE: 'Brisbane',
  AKL: 'Auckland',
};

// Case-insensitive city alias map. Keys are uppercase. Covers common abbreviations
// and alternate names users type in free-text fields that autocomplete may not catch.
export const CITY_ALIASES = {
  KL:           'Kuala Lumpur',
  HK:           'Hong Kong',
  HCM:          'Ho Chi Minh City',
  HCMC:         'Ho Chi Minh City',
  SAIGON:       'Ho Chi Minh City',
  NYC:          'New York',
  LA:           'Los Angeles',
  SF:           'San Francisco',
  DC:           'Washington',
  SUVARNABHUMI: 'Bangkok',
  'DON MUEANG': 'Bangkok',
  // Spaced pinyin variants found in real production hotel bookings (Plan 8 Task 1.2 sweep)
  'CHENG DU':   'Chengdu',
  'CHONG QING': 'Chongqing',
};

/**
 * Returns the city name for an IATA airport code, or null if not in the map.
 * @param {string|null|undefined} iataCode
 * @returns {string|null}
 */
export function cityFromIata(iataCode) {
  if (!iataCode) return null;
  return IATA_CITY[iataCode.trim().toUpperCase()] ?? null;
}

// owner decision 2026-12-22 (arrival pins): a byte-identical copy of frontend/src/utils/airportCoordinates.json, written by the same generator.
const AIRPORT_COORDINATES = Object.freeze(
  JSON.parse(readFileSync(new URL('./airportCoordinates.json', import.meta.url), 'utf8')).airports,
);

export function airportCoordinates(iataCode) {
  const code = typeof iataCode === 'string' ? iataCode.trim().toUpperCase() : '';
  return Object.hasOwn(AIRPORT_COORDINATES, code) ? AIRPORT_COORDINATES[code] : null;
}

// The IATA code of a stored airport string, bare ("SIN") or dashed ("SIN - Singapore Changi"); upper-case codes only.
export function airportCodeFromString(airportString) {
  if (!airportString) return null;
  return airportString.trim().match(/^([A-Z]{3})\s*(?:$|[-–])/)?.[1] ?? null;
}

/**
 * Attempts to extract a city from a formatted airport string like "CTU - Chengdu Shuangliu",
 * or from a bare three-letter code like "LHR" (D-40-27, Plan 40: the shape the MCP stores).
 * Tries IATA lookup first, then falls back to taking the text after the last " - ".
 * @param {string|null|undefined} airportString
 * @returns {string|null}
 */
export function cityFromAirportString(airportString) {
  if (!airportString) return null;
  const code = airportCodeFromString(airportString);
  if (code) {
    const fromMap = cityFromIata(code);
    if (fromMap || code === airportString.trim()) return fromMap;
  }
  // Fall back: take the segment after the last dash separator
  const dashIdx = airportString.lastIndexOf(' - ');
  if (dashIdx !== -1) {
    return airportString.slice(dashIdx + 3).trim() || null;
  }
  return null;
}

/**
 * Resolves common city abbreviations and alternate names to their canonical form.
 * Passthrough for already-canonical names. Never returns null — callers guard empty strings separately.
 * @param {string|null|undefined} str
 * @returns {string|null|undefined}
 */
export function canonicalCity(str) {
  if (!str) return str;
  return CITY_ALIASES[str.trim().toUpperCase()] ?? str;
}

// Read on first use, not at load: the script that writes the file imports the region list, and that import reaches this module.
let unsupportedAirportTable = null;

// The country of an airport in a place the AI region lock covers, else null (D-43-8, Plan 43; F-43-22).
export function unsupportedAirportCountry(iataCode) {
  unsupportedAirportTable ??= JSON.parse(readFileSync(new URL('./unsupportedAirports.json', import.meta.url), 'utf8')).airports;
  const code = typeof iataCode === 'string' ? iataCode.trim().toUpperCase() : '';
  return Object.hasOwn(unsupportedAirportTable, code) ? unsupportedAirportTable[code] : null;
}

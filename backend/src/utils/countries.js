// Country name → ISO 3166-1 alpha-2 code, for normalizing free-text country
// input (manual entry, Google Places secondary text like "Sichuan, China")
// into the codes destination_countries/mapConfig.js expect.

// Intl has no enumeration API for ISO 3166-1 region codes (Intl.supportedValuesOf
// only covers calendar/collation/currency/numberingSystem/timeZone/unit), so the
// code list itself is hardcoded — English names are still derived from Intl.DisplayNames
// rather than hand-maintained, since that data does change (renames, capitalization).
const REGION_CODES = [
  'AD', 'AE', 'AF', 'AG', 'AI', 'AL', 'AM', 'AO', 'AQ', 'AR', 'AS', 'AT', 'AU', 'AW', 'AX', 'AZ',
  'BA', 'BB', 'BD', 'BE', 'BF', 'BG', 'BH', 'BI', 'BJ', 'BL', 'BM', 'BN', 'BO', 'BQ', 'BR', 'BS', 'BT', 'BV', 'BW', 'BY', 'BZ',
  'CA', 'CC', 'CD', 'CF', 'CG', 'CH', 'CI', 'CK', 'CL', 'CM', 'CN', 'CO', 'CR', 'CU', 'CV', 'CW', 'CX', 'CY', 'CZ',
  'DE', 'DJ', 'DK', 'DM', 'DO', 'DZ',
  'EC', 'EE', 'EG', 'EH', 'ER', 'ES', 'ET',
  'FI', 'FJ', 'FK', 'FM', 'FO', 'FR',
  'GA', 'GB', 'GD', 'GE', 'GF', 'GG', 'GH', 'GI', 'GL', 'GM', 'GN', 'GP', 'GQ', 'GR', 'GS', 'GT', 'GU', 'GW', 'GY',
  'HK', 'HM', 'HN', 'HR', 'HT', 'HU',
  'ID', 'IE', 'IL', 'IM', 'IN', 'IO', 'IQ', 'IR', 'IS', 'IT',
  'JE', 'JM', 'JO', 'JP',
  'KE', 'KG', 'KH', 'KI', 'KM', 'KN', 'KP', 'KR', 'KW', 'KY', 'KZ',
  'LA', 'LB', 'LC', 'LI', 'LK', 'LR', 'LS', 'LT', 'LU', 'LV', 'LY',
  'MA', 'MC', 'MD', 'ME', 'MF', 'MG', 'MH', 'MK', 'ML', 'MM', 'MN', 'MO', 'MP', 'MQ', 'MR', 'MS', 'MT', 'MU', 'MV', 'MW', 'MX', 'MY', 'MZ',
  'NA', 'NC', 'NE', 'NF', 'NG', 'NI', 'NL', 'NO', 'NP', 'NR', 'NU', 'NZ',
  'OM',
  'PA', 'PE', 'PF', 'PG', 'PH', 'PK', 'PL', 'PM', 'PN', 'PR', 'PS', 'PT', 'PW', 'PY',
  'QA',
  'RE', 'RO', 'RS', 'RU', 'RW',
  'SA', 'SB', 'SC', 'SD', 'SE', 'SG', 'SH', 'SI', 'SJ', 'SK', 'SL', 'SM', 'SN', 'SO', 'SR', 'SS', 'ST', 'SV', 'SX', 'SY', 'SZ',
  'TC', 'TD', 'TF', 'TG', 'TH', 'TJ', 'TK', 'TL', 'TM', 'TN', 'TO', 'TR', 'TT', 'TV', 'TW', 'TZ',
  'UA', 'UG', 'UM', 'US', 'UY', 'UZ',
  'VA', 'VC', 'VE', 'VG', 'VI', 'VN', 'VU',
  'WF', 'WS',
  'YE', 'YT',
  'ZA', 'ZM', 'ZW',
];
const REGION_CODE_SET = new Set(REGION_CODES);

const NAME_TO_CODE = new Map();
const displayNames = new Intl.DisplayNames(['en'], { type: 'region' });
for (const code of REGION_CODES) {
  const name = displayNames.of(code);
  if (name) NAME_TO_CODE.set(name.toLowerCase(), code);
}

// Colloquial/alternate names Intl.DisplayNames doesn't cover or names differently.
const ALIAS_TO_CODE = {
  usa: 'US',
  'united states of america': 'US',
  uk: 'GB',
  'united kingdom': 'GB',
  england: 'GB',
  scotland: 'GB',
  wales: 'GB',
  'northern ireland': 'GB',
  'south korea': 'KR',
  korea: 'KR',
  'hong kong': 'HK',
  macau: 'MO',
  macao: 'MO',
  taiwan: 'TW',
  'czech republic': 'CZ',
  vietnam: 'VN',
  russia: 'RU',
};

// The country an IANA zone belongs to, from the platform's own region data (Intl.Locale's timeZones, the same
// source factZone.js's countryZone reads in the other direction): no zone table is kept here. A transit leg stores
// its arrival zone but not always its arrival country (an MCP flight to a bare "SIN" has neither a city nor a
// country field), so the zone is that leg's country evidence (D-40-28, Plan 40). Zones are compared in their
// canonical spelling (Asia/Kolkata and Asia/Calcutta are one zone). A zone listed under more than one region
// answers null, never a guess.
let zoneToCode = null;

function canonicalZone(zone) {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

export function countryCodeFromZone(zone) {
  if (typeof zone !== 'string' || zone.trim() === '') return null;
  if (!zoneToCode) {
    zoneToCode = new Map();
    for (const code of REGION_CODES) {
      for (const listed of new Intl.Locale(`und-${code}`).timeZones ?? []) {
        const key = canonicalZone(listed);
        if (!key) continue;
        zoneToCode.set(key, zoneToCode.has(key) && zoneToCode.get(key) !== code ? null : code);
      }
    }
  }
  const key = canonicalZone(zone.trim());
  return key ? (zoneToCode.get(key) ?? null) : null;
}

export function countryCodeFromName(input) {
  if (!input || typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (trimmed.length === 2) {
    const upper = trimmed.toUpperCase();
    if (REGION_CODE_SET.has(upper)) return upper;
  }

  // Google Places secondaryText can be "Region, Country" — the country is the last segment.
  const segment = trimmed.split(',').pop().trim().toLowerCase();
  return ALIAS_TO_CODE[segment] || NAME_TO_CODE.get(segment) || null;
}

// ISO alpha-2 code -> English display name (reverse of countryCodeFromName),
// via the same Intl.DisplayNames instance built above. Used by discovery to
// compose a disambiguating "City, Country (CC)" string for Claude when the
// day-pair's country is known (Plan 7 Wave 1, review scenario 4 — homonym
// cities like Chengdu/multiple Georgetowns).
export function countryNameFromCode(code) {
  if (!code || typeof code !== 'string') return null;
  const upper = code.trim().toUpperCase();
  if (!REGION_CODE_SET.has(upper)) return null;
  return displayNames.of(upper) || null;
}

// Plan 26 W4.5: code->name list for the frontend's country_required confirmation UI
// (the user must pick a real country rather than have one guessed at, per F-26-26/F-26-14).
// Reuses REGION_CODES and the same displayNames instance built above — no second data
// table, so this list can never drift out of sync with countryCodeFromName/countryNameFromCode.
export function listCountries() {
  return REGION_CODES
    .map((code) => ({ code, name: displayNames.of(code) }))
    .filter((entry) => Boolean(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name));
}

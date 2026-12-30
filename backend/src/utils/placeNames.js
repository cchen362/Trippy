// Strips punctuation and common geographic suffixes so "Dujiangyan & Scenic Area"
// and "Dujiangyan Scenic Area" collapse to the same canonical key.
//
// Mirrored in frontend/src/utils/placeNames.js; tests/claude.test.js holds the two equal
// (Plan 26 W1.3 / F-26-9). It lives here and not in services/claude.js because the MCP path uses it,
// and tests/mcpCostBoundary.test.js fails on any claude.js call made by an MCP tool.
//
// [^\w\s] with no /u flag made \w ASCII-only, so any pure-CJK name (e.g.
// 北京烤鸭, 故宫博物院) folded to "" — the first such item in a destination
// claimed normalized_name = '' and every subsequent one was silently skipped
// as a duplicate by insertPlaces (discoveryCatalogue.js). \p{L}\p{N} with /u
// keeps any Unicode letter or number instead of only ASCII word characters —
// canonicalGeoKey (utils/geoIdentity.js) is the fix template. This is
// forward-only: existing normalized_name values are NOT backfilled (W3 will
// have evidence about what a rewrite would merge before that's attempted).
// Deliberately no NFD/diacritic folding here — that would change dedupe for
// accented Latin names beyond this wave's scope.
//
// A name made only of those generic words ("Old Town", "City Centre") keeps
// them: stripped to nothing, every such name would be the same place.
export function normalizeName(str) {
  const collapse = (text) => text.replace(/\s+/g, ' ').trim();
  const folded = (str ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ');
  const stripped = collapse(folded
    .replace(/\b(scenic area|& area|& park|national park|historic district|old town|city centre|city center)\b/g, ''));
  return stripped || collapse(folded);
}

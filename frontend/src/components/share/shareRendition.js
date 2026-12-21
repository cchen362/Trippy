// D-42-5: a shared place card is drawn from a 750px rendition of its stored photo. The stored URL
// is an Unsplash imgix URL whose `w` parameter sets the width, so the rendition is the same URL
// with only `w` changed (F-42-30): `ixid` and every other parameter keep their value and order,
// and nothing is searched or fetched to make it.
const RENDITION_WIDTH = '750';

export function shareRenditionUrl(url) {
  if (typeof url !== 'string') return url ?? null;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (parsed.hostname !== 'images.unsplash.com') return url;

  const query = parsed.search.replace(/^\?/, '');
  const pairs = query === '' ? [] : query.split('&');
  let found = false;
  const next = pairs.map((pair) => {
    if (pair === 'w' || pair.startsWith('w=')) {
      found = true;
      return `w=${RENDITION_WIDTH}`;
    }
    return pair;
  });
  if (!found) next.push(`w=${RENDITION_WIDTH}`);
  return `${parsed.origin}${parsed.pathname}?${next.join('&')}${parsed.hash}`;
}

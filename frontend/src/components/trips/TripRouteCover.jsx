import { useId } from 'react';
import { wgs84ToGcj02 } from '../../utils/coordinates.js';

// Two layouts share one code path (projection, frame unification, de-collision, air/ground rule).
// 'card' is TripCard's absolutely positioned backdrop; 'masthead' (Plan 42 W3) is the share page's
// in-flow band, drawn at its own 343x132 size so the route fills the width of a phone screen.
//
// Card: the route region is a top-right hero band inside the 600x300 viewBox. It is deliberately
// confined to the UPPER portion (Y1=146 of 300) so a data-driven route never dips into
// the bottom-anchored title/date in TripCard's copy layer. The card is drawn with
// preserveAspectRatio=slice into a 264px (desktop) / 236px (mobile) tall card with no
// vertical crop, so viewBox-y 146 maps to ~128px (desktop) / ~115px (mobile) — clear of
// the title band that begins ~160px down. The right/wide extent keeps E-W trips legible;
// the overlay's dark-left wedge keeps the copy legible over the route.
// Card labels always point INWARD (toward the region centre) so they never run off the
// card's right edge on the narrow mobile viewport, where preserveAspectRatio=slice
// crops the viewBox to roughly x[96..503]. A node right of centre anchors its label
// to the left; a node left of centre anchors right. The masthead is not cropped, so its
// labels point OUTWARD from the route and the nodes are hollow, as the approved mockup draws them.
const LAYOUTS = {
  card: {
    vw: 600,
    vh: 300,
    x0: 250,
    x1: 500,
    y0: 36,
    y1: 146,
    pad: 0.08, // fractional padding applied inside the region on the long axis
    labelsInward: true,
    graticule: { vx: 150, vStep: 105, vCount: 5, vBulge: 34, vOver: 20, hy: 70, hStep: 85, hCount: 3, hBow: 26, hStartX: 120, hOver: 20 },
  },
  masthead: {
    vw: 343,
    vh: 132,
    x0: 96,
    x1: 244,
    y0: 40,
    y1: 100,
    pad: 0,
    labelsInward: false,
    graticule: { vx: 40, vStep: 70, vCount: 5, vBulge: 14, vOver: 10, hy: 28, hStep: 38, hCount: 3, hBow: 12, hStartX: -10, hOver: 10 },
  },
};
function isLocated(node) {
  return Number.isFinite(node?.lat) && Number.isFinite(node?.lng);
}

// Whether this trip has any renderable route geometry (≥1 located node). TripCard
// uses this to decide the typographic fallback in its copy layer — the fallback's
// gold cue must sit ABOVE the legibility overlay, which only the copy layer can.
export function hasLocatedGeo(destinationsGeo) {
  return (destinationsGeo || []).some(isLocated);
}

// How many nodes the cover would actually draw: located, with duplicates collapsed, exactly as
// the cover itself counts them. The share page asks this before drawing a masthead route (D-42-6).
export function locatedCount(destinationsGeo) {
  return dedupeLocated(unifyCoordinateFrame((destinationsGeo || []).filter(isLocated))).length;
}

function sameCountry(a, b) {
  const ca = (a || '').toUpperCase() || null;
  const cb = (b || '').toUpperCase() || null;
  return ca === cb;
}

// Collapse consecutive/duplicate located nodes that share the exact same lat/lng —
// keeps a route from drawing a zero-length segment onto itself.
function dedupeLocated(nodes) {
  const out = [];
  for (const node of nodes) {
    const prev = out[out.length - 1];
    if (prev && prev.lat === node.lat && prev.lng === node.lng) continue;
    out.push(node);
  }
  return out;
}

// Invariant 6: never silently mix coordinate frames. GCJ-02 (mainland-China provider
// output) and WGS-84 (everywhere else) disagree by up to a few hundred meters, which
// reads as a visibly wrong bearing at this schematic scale once a trip crosses the
// China border (e.g. Shanghai + Okinawa). We only have the forward wgs84->gcj02
// transform (no inverse), so if ANY node in the trip is already gcj02, we push every
// wgs84/null/unknown node through wgs84ToGcj02 so the whole set shares one frame.
// wgs84ToGcj02 no-ops outside mainland China, so non-China nodes are unaffected either way.
function unifyCoordinateFrame(nodes) {
  const hasGcj02 = nodes.some((n) => n.coordinateSystem === 'gcj02');
  if (!hasGcj02) return nodes;
  return nodes.map((n) => {
    if (n.coordinateSystem === 'gcj02') return n;
    const converted = wgs84ToGcj02(n.lat, n.lng);
    return { ...n, lat: converted.lat, lng: converted.lng };
  });
}

// Fit the trip's own lng/lat bounding box into the route region with a single uniform
// scale (so real bearings/shape are preserved) rather than stretching each axis
// independently. A tight cluster (small span) gets scaled UP to fill the region, so a
// 3-city cluster like Shanghai/Suzhou/Hangzhou still reads as spread out, not cramped.
function buildProjector(nodes, layout) {
  const lats = nodes.map((n) => n.lat);
  const lngs = nodes.map((n) => n.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);

  const regionW = (layout.x1 - layout.x0) * (1 - layout.pad);
  const regionH = (layout.y1 - layout.y0) * (1 - layout.pad);
  const regionCx = (layout.x0 + layout.x1) / 2;
  const regionCy = (layout.y0 + layout.y1) / 2;

  const lngSpan = maxLng - minLng;
  const latSpan = maxLat - minLat;
  const EPS = 1e-6;

  let scale;
  if (lngSpan < EPS && latSpan < EPS) {
    scale = 0; // degenerate — caller treats this as a single-node case
  } else if (lngSpan < EPS) {
    scale = regionH / latSpan;
  } else if (latSpan < EPS) {
    scale = regionW / lngSpan;
  } else {
    scale = Math.min(regionW / lngSpan, regionH / latSpan);
  }

  const midLng = (minLng + maxLng) / 2;
  const midLat = (minLat + maxLat) / 2;

  return (lat, lng) => {
    const x = lngSpan < EPS ? regionCx : regionCx + (lng - midLng) * scale;
    const y = latSpan < EPS ? regionCy : regionCy - (lat - midLat) * scale;
    return [x, y];
  };
}

function buildGraticule(layout) {
  const { vw, vh, graticule: g } = layout;
  const paths = [];
  for (let i = 0; i < g.vCount; i++) {
    const bx = g.vx + i * g.vStep;
    paths.push(`M ${bx} -${g.vOver} Q ${bx + g.vBulge} ${vh / 2} ${bx} ${vh + g.vOver}`);
  }
  for (let j = 0; j < g.hCount; j++) {
    const by = g.hy + j * g.hStep;
    paths.push(`M ${g.hStartX} ${by} Q ${vw / 2} ${by - g.hBow} ${vw + g.hOver} ${by}`);
  }
  return paths;
}
function groundPath(a, b) {
  const cxp = (a[0] + b[0]) / 2 + (b[1] - a[1]) * 0.12;
  const cyp = (a[1] + b[1]) / 2 - (b[0] - a[0]) * 0.12;
  return `M ${a[0]} ${a[1]} Q ${cxp} ${cyp} ${b[0]} ${b[1]}`;
}

function airPath(a, b) {
  const mx = (a[0] + b[0]) / 2;
  const my = (a[1] + b[1]) / 2 - 62;
  return `M ${a[0]} ${a[1]} Q ${mx} ${my} ${b[0]} ${b[1]}`;
}

const LABEL_MIN_GAP = 16; // ~1.45x the 11px label, enough to keep a dense cluster legible
const LABEL_OFFSET = 13; // node → label gap
const LABEL_CHAR_W = 6.6; // DM Mono advance at font-size 11 (monospace, so exact enough)

function labelAnchor(x, layout) {
  const rightOfCentre = x > (layout.x0 + layout.x1) / 2;
  return rightOfCentre === layout.labelsInward ? 'end' : 'start';
}

// Estimated horizontal extent [xMin, xMax] of a node's label, accounting for anchor side.
function labelExtent(p, layout) {
  const w = (p.name || '').length * LABEL_CHAR_W;
  if (labelAnchor(p.x, layout) === 'end') {
    const right = p.x - LABEL_OFFSET;
    return [right - w, right];
  }
  const left = p.x + LABEL_OFFSET;
  return [left, left + w];
}

// GLOBAL label de-collision — not per-side. Inward-pointing labels on close nodes
// (e.g. a Shanghai/Suzhou cluster at the same latitude) can point toward each other
// and overlap across anchor sides, which a per-side pass never catches. Sort by y and
// push any label down whose x-range overlaps an already-placed label within one
// line-height, regardless of which side each is anchored.
function layoutLabels(points, layout) {
  const meta = points.map((p, idx) => ({ idx, y: p.y + 3.5, ext: labelExtent(p, layout) }));
  const order = meta.slice().sort((a, b) => a.y - b.y);
  const placed = [];
  for (const m of order) {
    for (const q of placed) {
      const overlapsX = m.ext[0] < q.ext[1] && q.ext[0] < m.ext[1];
      if (overlapsX && m.y - q.y < LABEL_MIN_GAP) {
        m.y = q.y + LABEL_MIN_GAP;
      }
    }
    placed.push(m);
  }
  const labelY = new Array(points.length);
  meta.forEach((m) => { labelY[m.idx] = m.y; });
  return labelY;
}

// How a node and its label are inked. The card keeps its soft ring and gold dot; the masthead draws the
// mockup's hollow node (ink centre, cream ring) so two cities read as two places, with tokens for every colour.
function inkFor(layout, { muted, active }) {
  if (layout === LAYOUTS.masthead) {
    return {
      route: 'var(--gold)',
      routeAlpha: 1,
      strokeWidth: 1.6,
      label: 'var(--cream-dim)',
      labelSpacing: 1.6,
      hollowNode: true,
    };
  }
  return {
    route: muted ? 'rgba(240,234,216,0.34)' : '#c9a84c',
    soft: muted ? 'rgba(240,234,216,0.14)' : 'rgba(201,168,76,0.3)',
    glow: muted ? 'rgba(240,234,216,0.05)' : 'rgba(201,168,76,0.14)',
    routeAlpha: active ? 1 : (muted ? 0.6 : 0.82),
    strokeWidth: active ? 1.7 : 1.4,
    label: muted ? 'rgba(240,234,216,0.34)' : 'rgba(240,234,216,0.62)',
    labelSpacing: 1.4,
    hollowNode: false,
  };
}

function Node({ x, y, primary, ink }) {
  if (ink.hollowNode) {
    return <circle cx={x} cy={y} r={3.6} fill="var(--ink-deep)" stroke="var(--cream)" strokeWidth="1.2" />;
  }
  return (
    <>
      <circle cx={x} cy={y} r={primary ? 8 : 6.5} fill="none" stroke={ink.soft} strokeWidth="1" />
      <circle cx={x} cy={y} r={primary ? 3.4 : 2.6} fill={ink.route} fillOpacity={ink.routeAlpha} />
    </>
  );
}

function Label({ x, y, anchor, name, ink }) {
  return (
    <text
      x={anchor === 'end' ? x - LABEL_OFFSET : x + LABEL_OFFSET}
      y={y}
      textAnchor={anchor}
      fill={ink.label}
      fontFamily="'DM Mono', monospace"
      fontSize="11"
      letterSpacing={ink.labelSpacing}
    >
      {(name || '').toUpperCase()}
    </text>
  );
}

export default function TripRouteCover({ destinationsGeo = [], status = 'upcoming', layout: layoutName = 'card' }) {
  const reactId = useId();
  const layout = LAYOUTS[layoutName] || LAYOUTS.card;
  const masthead = layout === LAYOUTS.masthead;
  const muted = status === 'past';
  const active = status === 'active';

  const located = dedupeLocated(unifyCoordinateFrame((destinationsGeo || []).filter(isLocated)));

  // 0 located nodes → no SVG cover at all. The designed typographic state (gold
  // hairline above the title) is rendered by TripCard in its copy layer, ABOVE the
  // legibility overlay — a cue placed here would be painted over and read as blank.
  if (located.length === 0) {
    return null;
  }

  const ink = inkFor(layout, { muted, active });
  const glowId = `route-glow-${reactId.replace(/[:]/g, '')}`;
  const graticulePaths = buildGraticule(layout);
  const graticuleStroke = masthead ? 'rgba(240,234,216,0.07)' : 'rgba(240,234,216,0.05)';

  // The card is a backdrop (decorative, cropped to fill); the masthead is a whole figure in the page flow.
  const svgProps = masthead
    ? {
      className: 'share-cover',
      viewBox: `0 0 ${layout.vw} ${layout.vh}`,
      preserveAspectRatio: 'xMidYMid meet',
      role: 'img',
      'aria-label': `Route: ${located.map((n) => n.name).filter(Boolean).join(' to ')}`,
    }
    : {
      className: 'absolute inset-0 w-full h-full',
      viewBox: `0 0 ${layout.vw} ${layout.vh}`,
      preserveAspectRatio: 'xMidYMid slice',
      'aria-hidden': 'true',
    };

  const defs = masthead ? null : (
    <defs>
      <radialGradient id={glowId} cx="0.5" cy="0.5" r="0.5">
        <stop offset="0%" stopColor={ink.glow} />
        <stop offset="100%" stopColor="rgba(201,168,76,0)" />
      </radialGradient>
    </defs>
  );
  const graticule = (
    <g stroke={graticuleStroke} strokeWidth="1" fill="none">
      {graticulePaths.map((d, i) => <path key={i} d={d} />)}
    </g>
  );

  if (located.length === 1) {
    const only = located[0];
    const x = (layout.x0 + layout.x1) / 2;
    const y = (layout.y0 + layout.y1) / 2;
    const anchor = labelAnchor(x, layout);
    return (
      <svg {...svgProps}>
        {defs}
        {graticule}
        {!masthead && <ellipse cx={x} cy={y} rx={150} ry={120} fill={`url(#${glowId})`} />}
        <Node x={x} y={y} primary ink={ink} />

        <Label x={x} y={y + 3.5} anchor={anchor} name={only.name} ink={ink} />
      </svg>
    );
  }

  const project = buildProjector(located, layout);
  const points = located.map((n) => {
    const [x, y] = project(n.lat, n.lng);
    return { x, y, name: n.name, countryCode: n.countryCode };
  });

  const cx = points.reduce((s, p) => s + p.x, 0) / points.length;
  const cy = points.reduce((s, p) => s + p.y, 0) / points.length;

  // Plan 22 D4: air-vs-ground is INFERRED from countryCode clustering — a hop
  // between country clusters draws as a dashed lofted arc, a hop within one draws
  // solid. This is an honest heuristic on available data, not a claim about the
  // actual transport mode. It is not a bug that a long domestic leg reads as ground.
  const segments = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const isAir = !sameCountry(a.countryCode, b.countryCode);
    segments.push({
      key: `${i}`,
      d: isAir ? airPath([a.x, a.y], [b.x, b.y]) : groundPath([a.x, a.y], [b.x, b.y]),
      isAir,
    });
  }

  const labelY = layoutLabels(points, layout);

  return (
    <svg {...svgProps}>
      {defs}
      {graticule}
      {!masthead && <ellipse cx={cx} cy={cy} rx={150} ry={120} fill={`url(#${glowId})`} />}
      {segments.map((seg) => (
        <path
          key={seg.key}
          d={seg.d}
          fill="none"
          stroke={ink.route}
          strokeWidth={ink.strokeWidth}
          strokeLinecap="round"
          strokeOpacity={masthead ? undefined : ink.routeAlpha}
          strokeDasharray={seg.isAir ? '2 6' : 'none'}
        />
      ))}
      {points.map((p, idx) => (
        <g key={idx}>
          <Node x={p.x} y={p.y} primary={idx === 0} ink={ink} />
          <Label x={p.x} y={labelY[idx]} anchor={labelAnchor(p.x, layout)} name={p.name} ink={ink} />
        </g>
      ))}
    </svg>
  );
}
# Screens: Design and Phone Rules

## Design & Aesthetic Rules

**Refer to:** `docs/superpowers/specs/2026-04-23-trippy-design.md` §12 for the implemented design language.

**`frontend/src/index.css` is the single source of truth for design tokens** — it is the only app stylesheet loaded (Leaflet's own CSS is the other import), so its `:root` values are what ship. **Read that file directly for every token value; no other file, this one included, carries a copy.** `docs/superpowers/mockups/trippy-revamped-system.css` is a design **input**, not loaded by the app; it is the owner-blessed reference the shared tokens were reconciled *toward*. As of the 2026-07-22 token-reconciliation session the two files agree on shared tokens. When they next diverge, index.css wins for anything that ships — never copy a mockup value into production without verifying it in the app at 375px and desktop. The external Luxury Dark Design System package and other files under `docs/superpowers/mockups/` remain design inputs only; do not silently replace production tokens or component behavior from a mockup.

**No AI Slop.**
- No Inter, Roboto, Arial, or system-ui as the primary font
- No purple gradients on white/dark backgrounds as a default reach
- No generic card layouts that could belong to any SaaS dashboard
- No clichéd color schemes — commit to the palette defined in `index.css`

**The palette is fixed. Do not deviate.** The token *inventory* — read `frontend/src/index.css` `:root` for the values:

- Surfaces: `--ink-deep` (the page, and the inside of a form field)
- Hairlines: `--ink-border` (cream-based, **not** white)
- Accent: `--gold` (single accent, once per component), `--gold-line` (gold border), `--gold-soft` (hover and focus of a list row only, never a resting fill)
- Text: `--cream` (primary), `--cream-dim` (secondary), `--cream-mute` (muted/label)
- Shared edges and depth: `--ink-border-strong`, `--shadow-deep`, `--radius-l`
- Obsidian material, for every card and panel: `--obsidian-*`, `--foil`

The five alpha tokens (`--ink-border`, `--gold-soft`, `--gold-line`, `--cream-dim`, `--cream-mute`) were reconciled to the revamped values on 2026-07-22; flipping any of them restyles every screen.

**Consume tokens via `var(--token)`, never a baked rgba literal** (this holds for JSX inline styles too — `style={{ color: 'var(--cream-dim)' }}` works). Hardcoding a token's current value forks it: when the token flips, the literal diverges and drifts off-palette. Deliberate one-off alphas that are *not* a shared token (e.g. discovery's local gold ramp, a component's tuned fill/border pairing) may stay literal — but anything serving a shared token's role must reference the token.

**Every sheet wears the obsidian material (Plan 40, D-40-20).** `ModalShell`'s panel takes `--obsidian-surface`, `--obsidian-border` and `--shadow-deep`; its footer is transparent over an `--obsidian-divider` rule. Nothing painted inside a sheet carries a solid fill of its own (it shows as a grey band). Form fields are carved in, not raised: `.modal-input`, or `.field-well` on a field with its own layout.

**Discovery wears it too (owner decision 2026-12-26).** Its cards, the Details sheet, the "Add to day" list, the "On the map" rows and the curation manifest take `--obsidian-surface` and `--obsidian-border`. A Discovery card is never given a `transform`: its Details sheet is `position: fixed` inside it, and a transform would trap the sheet in the card. The layout stays Plan 14's.

**So does every other card and panel (owner decision 2026-12-26).** Logistics cards, co-pilot bubbles and proposals, trip cards, the public page's place cards and whatever floats on the map take `--obsidian-surface` and `--obsidian-border`, with no grey band painted over them; `--obsidian-divider` parts their sections. A gold control is an outline with no fill, because a gold wash over near-black reads as olive grey: selected choices take a `--gold` edge, actions `--gold-line`. No grey surface token is left; do not add one. See `docs/DECISIONS.md` ("Obsidian everywhere").

**Typography is fixed. Three fonts only:**
- `Playfair Display` italic — city/place names and section titles only
- `Cormorant Garamond` — body text, notes, narrative
- `DM Mono` — all UI labels, times, badges, confirmation refs

**Photography treatment:**
- Full-bleed `object-fit: cover` within card bounds
- Gradient overlay: `linear-gradient(100deg, rgba(13,11,9,0.92) 0%, rgba(13,11,9,0.30) 65%, rgba(13,11,9,0.05) 100%)`
- Transit stops: no card and no photo; render as subordinate inline itinerary text

**Gold accent discipline:**
Used once per component. On type badges, active indicators, confirmation refs. Never as a background fill.

## Mobile-First and Interaction Rules

- Design and verify at 375px first. Desktop is a wider treatment of the same information architecture, not a separate product.
- Touch targets must remain usable on a phone. Forms and sheets must keep critical actions reachable with the software keyboard open.
- Do not port touch gestures to desktop. Provide explicit pointer/keyboard controls.
- Avoid uninitiated motion. Content growth must not resize the co-pilot sheet, switch tabs, or move the user unexpectedly.
- Preserve reduced-motion support for new animation work.
- **A field's text is never under 16px, on any device (2026-12-22).** iOS zooms the page into a focused input, textarea or select whose text is smaller and does not zoom back out. The floor lives in `frontend/src/index.css` (`.modal-input` and a base `input, textarea, select` rule for fields that set no size) and is held by `frontend/src/fieldTextFloor.test.js`, which reads every field's inline `fontSize`, Tailwind size classes and the `index.css` rules for its classes. Keep the look with padding or tracking, never with a smaller size, and never by disabling zoom in the viewport meta (`maximum-scale`, `user-scalable=no`), which takes pinch-zoom away from everyone.
- **A screen you go to opens at its top (2026-12-22).** `BrowserRouter` manages no scroll, so `components/common/RouteScroll.jsx` (mounted once in `App.jsx`) scrolls to the top when the path changes and returns a screen to where it was left on Back/Forward, with the browser's own restoration off. Do not add per-page `scrollTo` calls for this.
- **Date and time fields fit their container (2026-12-22).** iOS draws `date`, `time` and `datetime-local` inputs as native controls whose own width ignores `width: 100%`. The base rule in `index.css` drops the native appearance and the automatic minimum width; a form grid of fields declares `grid-cols-1` at phone width (an unstated column is `auto` and grows to its widest content), and a `flex-1` wrapper around a field carries `min-w-0`.
- **The app runs edge to edge; controls stay out of the safe areas (2026-12-22, owner-approved).** `frontend/index.html` sets `viewport-fit=cover`, so the installed iPhone PWA draws under the home indicator and, in landscape, beside the notch. `index.css` `:root` names those strips once: `--safe-bottom`, `--safe-left`, `--safe-right` (each `env(safe-area-inset-*)`, zero in a desktop browser), plus the bottom nav's `--nav-height` (48px) and `--nav-bottom-inset` (`--safe-bottom` less 14px, at least 4px). The nav stops short of the full strip on purpose: the indicator fills only its lowest ~13px, and a bar of small labels padded by all 34px read as half empty on the owner's iPhone (owner chose this, 2026-12-22; 69px bar, labels about 50px up). Anything anchored to the bottom or to a screen edge reads these: the bottom nav pads `--nav-bottom-inset`, the co-pilot button sits `--nav-height + --nav-bottom-inset + 28px` up, a sheet's footer, the co-pilot composer (keyboard closed) and the full-screen Discovery and document viewer pad the bottom, and `body`, sheets and full-screen overlays pad left and right. Read the variables, never `env()` directly and never a fixed pixel guess. To preview on a desktop browser, set `--safe-bottom: 34px` on `<html>` (the iPhone's value).

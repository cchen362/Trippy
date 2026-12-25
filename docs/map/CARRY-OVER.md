# What did not carry over

Trippy's map was the second one made with the tool in `ops/map/`, which was written for the owner's Edward repository and copied here unchanged at its commit `4dec146`. This is the list of what did not fit, for whoever makes the tool into a reusable skill. Written 2026-12-26, from doing it once.

Everything here is a finding about the tool, not a task for this repository. A fix is made in Edward and copied.

## 1. What the tool assumed about Edward

**Theme**

- The theme reader expected the `:root` rule to be the first thing in the file or to follow a closing brace. Trippy's stylesheet starts with `@import` and `@tailwind` lines, so nothing was found. Fixed in Edward at `4dec146` before the copy.
- A colour must be a real value where the theme points. Trippy's tokens are. A project whose tokens are `var(...)` chains must point at the end of the chain.

**Fonts**

- The page needs font files in the repository. Trippy loads its three from Google and had none, so they were downloaded: 38,804, 37,640 and 14,820 bytes, all under the SIL Open Font License 1.1, with each licence text beside its font. The tool does not ask for a licence or mention one, and Edward's own fonts folder holds no licence texts.
- One file per role means one weight for a font that is not variable. DM Mono at 500 looked heavy everywhere, so 400 is used everywhere.
- The template sets headings at weight 600. Trippy's design has Playfair Display italic at 400.
- The font rule has no `font-style`, so an italic file is declared as upright. It looks right only because the file itself is italic.
- Stop names are fixed at 15 px. Cormorant Garamond has small letters for its size, so all text here looked smaller than in Edward. The owner had to squint at the top of the page. Fixed in Edward at `169d77b`; see section 7.
- `fit` corrects the estimated width of a name. The tool warns when a font runs wider than the estimate and never when it runs narrower. Cormorant measured 0.77 to 0.89 of the estimate, average 0.83, so `fit` was 0.9 at first. Without measuring, the layout check refuses positions that are fine. Section 7 changed the number.

**Decision ids**

- The copied files cite `D-074-1` to `D-074-6`. Those are Edward's plan and mean nothing here. `docs/DECISIONS.md` says so.
- Trippy marks decisions in two notations, `D-40-8` and the older `Plan 9 D4`, so `map.json` has its own pattern. Decisions written as prose ("owner decision 3") are not listed by the map.

**Limits**

- There are exactly eight line colours, so eight lines is a hard ceiling. Trippy uses all eight. A ninth journey would mean merging two.

## 2. The hooks

This was the largest difference.

- Edward has no committed hooks folder, so its installer copies hooks into `.git/hooks/`. Trippy commits its hooks in `.githooks/` and sets `core.hooksPath` to that, so git never reads `.git/hooks/` here.
- **The installer reports a false success here.** Run in a scratch clone, it said "The map's hooks are in" `.git/hooks` and that git runs them. Git runs `.githooks`. Its proof passed because Trippy's own hook answered.
- Comments in the copied hooks say never to set `core.hooksPath` and that the files are installed in `.git/hooks/`. Neither is true here.
- Trippy's `pre-commit` ended with "if the secrets scan passes, exit 0". Anything added after that line would never have run. The scan had to be turned round: stop on failure, carry on when it passes. Appending a line to an existing hook is therefore not safe in general.
- The arrangement: `.githooks/pre-commit` runs the secrets check, then hands over to `ops/map/hooks/pre-commit`. `.githooks/post-commit`, `post-merge` and `post-checkout` each hand over to `ops/map/hooks/post-commit`. `commit-msg` is unchanged.
- The tool's `post-merge` and `post-checkout` start `post-commit` directly, and the files are stored without the executable bit, so on Linux that start would be refused. Trippy's wrappers call it through `sh` instead.
- Trippy's hooks travel with the branch, because `core.hooksPath` is a relative path. A branch cut before the map has the old hook and is not checked. That is right, and it differs from Edward, where one installed hook serves every branch.
- Git runs no `pre-commit` for a clean merge, a rebase or a cherry-pick, in either repository.
- `.gitattributes` needed a line to keep the copied hooks at LF. On Windows `git archive` gave them CRLF, so `git show` was used for the copy.

Proven with real commits in a scratch clone, removed afterwards: an unclaimed file is refused by name; a made-up secret is refused before the map's check starts, and is refused on its own when the map would pass; a renamed file is refused with its stop and its new name; a file in a claimed folder commits and the page redraws; missing Python or gitleaks refuses with a sentence. The map's part takes 0.5 s, the whole `pre-commit` 1.0 s and the redraw 1.1 s.

## 3. Where the metaphor strained

- **Opening a trip is not a journey.** It is the most used thing in Trippy, and it reads everything at once. As a line it would touch most stops and say nothing. It is a place, "The trip itself", like the front door and the database.
- **Today is a reading, not a destination.** Only the Booking line ends there, though the screen shows places too.
- **The phone is both ends.** Most journeys start on a form and end on a screen of the same app. One band would have made every line a loop, so there are two: where you begin, and your screens.
- **Outside services are drawn as stops on the way**, but the files on them are Trippy's own client code, which runs in the app. The band says where the work happens, not where the file runs.
- **A question and answer goes out and back.** Flight and place search is drawn as a detour up and down again, which costs crossings.
- **One line feeds another.** Adding a Discovery idea to a day starts a Place journey. The map does not draw that join; the words on the stops say it.
- **The AI pause is a guard, not a journey.** The dotted line fits it well. It passes only some of the things it guards; the diamond marks the rest.
- A band's title is always at its top left, which rules out names and lines there and decided several rows.

## 4. Files

- Trippy has 166 test files, against 58 checks listed on Edward's stops. They hang on stops by pattern, which works, but a busy stop's panel becomes a long list of commands. Logistics lists 20. The panel has no way to shorten that list, though it already does for decisions.
- Four groups needed a ruling on where they belong: the model-comparison bench (about 105 files, on the Claude stop), one-off repair scripts with their own tests (off the map), old browser captures (off the map), and shared test setup.
- A test's name does not say whether it tests a one-off. One was put off the map at first and tests live behaviour.
- No check can see that a stop's words are wrong. Two were corrected only by reading the code again.

## 5. How long it took

- Reading Trippy for the proposal: about 4 minutes, by an agent, with an engineering guide that already described the architecture.
- First complete `map.json`: about 4 minutes after starting the copy.
- First passing check: about 5 minutes. The first layout had 6 refusals, all names or lines touching.
- Refining the layout and words: about 3 minutes more.
- Hooks, guide, proof and browser checks took longer than the map.

These are an agent's times. The owner's part was one decision, on the lines and bands in words, before anything was drawn.

## 6. Taking a later fix

On the same day Edward's page learned to fit the window (its commit `5c29b72`), and Trippy took it. Two files were copied and one number changed by hand.

- **Copying the files was not enough, and nothing said so.** The new page measures the window against `canvas`, so empty canvas around the bands now costs text size. Trippy's was 10 units wide of its bands on every side. The check passes either way. The only word of it is in the builder's opening comment. The tool could work the canvas out from the bands, or refuse a loose one.
- **The tool has no version.** Nothing in it says which copy a repository holds. Trippy now writes the Edward commit in `docs/ENGINEERING.md`, "The Map". A skill should stamp this itself.
- **An update needs a list of what the data must change,** kept with the tool. Here it took reading the difference between two commits.
- **A new ruling comes with the files.** The template now cites `D-074-7`, so Trippy's decisions list needed it too, or the id would lead nowhere.
- **The order that worked:** list what changed in the tool's folder since the recorded commit, copy only those files, compare each with the original by git's own hash, change the data, run the check, look at the page at several window sizes, then record the new commit. Never merge by hand, because a repository that edits its copy cannot take the next fix this way.
- **11 px is not equally readable in every font.** It is the size the font is set at. Cormorant Garamond's letters are small for their size, so 11 px here looked smaller than 11 px in Edward. Fixed by the next copy, below.

Measured with that copy, all of the map in view without scrolling:

| Window | Stop names | With a stop's panel open |
|---|---|---|
| 1920 x 950 | 11.5 px | 11.0 px, no scrolling |
| 1840 x 1000 | 12.1 px | 10.4 px, no scrolling |
| 1280 x 800 | 9.2 px | 9.0 px, scrolls both ways |

At 1280 the width is the limit and not the height, so names are under 11 px there whatever the window's height.

## 7. The third copy: text size

The owner looked at the map and could read the stop names, even with a panel open, but had to squint at the subtitle, the line buttons and the key. Edward's `169d77b` has the browser scale each font until its small letters are equally tall. Trippy took it the same day.

- **The size now needs nothing from a repository. The width still does.** A font that is scaled up also runs wider, and the builder cannot read a font file. So `fit` had to go from 0.9 to 1.18 for Cormorant Garamond, and to 1.10 for DM Mono, which had none.
- **The commit check cannot see that step.** With the old numbers it passed, while names were drawn up to 31% wider than it reckoned. Only the page says so, in the browser's console, and nobody looks there unasked. A skill must open the page in a browser after every copy and treat any console line as a refusal.
- **The console's numbers were right the first time.** It asked for 1.18 and 1.10. With them it is silent, and the widest name is 0.996 of what the check reckons.
- **Once the numbers were true, the check did its work.** It refused "Discovery desk" for touching its band's edge, and 4 units to the right mended it. Measure the fonts before laying out a new map, or the layout is done twice.
- **Bigger text takes room from the map.** At 1280 px wide the subtitle no longer fits beside the title and takes a row of its own, so at 1280 x 800 the page now scrolls 8 px. At 1840 px the open key takes two rows, and the map shrinks to make room. The wide windows still show everything.
- **One look by the owner on their own screen found what the measurements missed.** 11 px was a correct number, and the text was still too small.

| Window | Whole map without scrolling | With the key open | With a stop's panel open |
|---|---|---|---|
| 1920 x 950 | Yes | Yes | Yes |
| 1840 x 1000 | Yes | Yes | Yes |
| 1280 x 800 | 8 px short | Scrolls 70 px | Scrolls both ways |

## 8. What a skill should find out first

It can detect these, and should say what it found:

1. Whether `core.hooksPath` is unset, global or set to a folder in the repository, and whether a hook manager is in use.
2. What an existing `pre-commit` does, and every line where it can exit 0 early.
3. The stylesheet and the block that hold the design tokens, and whether each value is a real colour.
4. The fonts: files in the repository, or loaded from elsewhere, and under which licence.
5. How decisions are marked in code, and in how many notations.
6. Where tests live, what runs one of them, and how many there are.
7. Where the engineering guide and the decisions list are.
8. Whether `.gitattributes` keeps shell scripts at LF, and whether `python` is on the path git gives a hook.
9. Whether the repository is public, before anything is put in a blurb or a picture.

It should ask the owner these, in words, before drawing:

1. What travels through the product, in at most eight journeys.
2. Where each journey starts and ends, and whether those are the same place.
3. What is used by nearly everything, and so is a place and not a line.
4. Which steps deserve the symbol. Here it is "asks Claude".
5. Whether fonts may be downloaded and committed.

It should also:

- Prove the hook by making it refuse a commit in a scratch clone, and check that the refusal came from the hook it installed.
- Wait for the panel's 0.2 s slide before a browser check reads it or takes a picture. Checking sooner reported two failures that were not there.

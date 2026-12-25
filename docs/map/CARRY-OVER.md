# What did not carry over

**This list is closed.** Version 2 of the tool and the owner's `architecture-map` skill, both 2026-12-26, dealt with all 13 open items below. What became of each is in the owner's Edward repository, `docs/plans/074_THE_MAP.md`, M5. The rest stands as the record of the second map, and what it says about the tool describes the version before.

Trippy's map was the second one made with the tool in `ops/map/`. The tool was written for the owner's Edward repository and is copied here unchanged. This is what did not fit, for whoever makes it into a reusable skill. Final, 2026-12-26, after four copies and the owner's approval of the map.

Everything here is a finding about the tool, not a task for this repository. A fix is made in Edward and copied.

| Copy | Edward commit | Why it was taken | What Trippy had to change with it |
|---|---|---|---|
| 1 | `4dec146` | The first map | Everything: data, fonts, hooks, guide |
| 2 | `5c29b72` | Fit the window without scrolling | `canvas` cut to one unit around the bands |
| 3 | `169d77b` | Text too small in Trippy's font | `fit` for two fonts, one stop moved |
| 4 | `d2ccc9c` | A stop sat on the edge of its band | Two stops moved |

## 1. Still open in the tool at `d2ccc9c`

Most important first. Sections 2 to 5 give the detail.

1. The installer reports success in a repository whose hooks live in a committed folder, though git never runs what it installed.
2. An existing `pre-commit` can end the script before anything added to it runs. The tool does not look.
3. A `fit` that is too low passes the commit check. Only the browser's console says so.
4. A `canvas` that is too loose passes the check too, and costs text size.
5. The tool carries no version, and no list of what a new version needs from the data.
6. The copied hooks are stored without the executable bit, and two of them start a third directly, which would fail on Linux.
7. The copied hooks need a line in the repository's `.gitattributes` to stay at LF. Nothing adds it or checks for it.
8. The comments in the copied hooks and the installer describe Edward's arrangement, and are untrue here.
9. The tool cites Edward's decision ids, which lead nowhere in another repository.
10. Fonts must be files in the repository. Nothing says so early, and nothing asks for their licence.
11. The font rule has no `font-style`, and headings are always weight 600.
12. There are eight line colours, so eight lines at most.
13. A stop with many tests has a long panel. Decisions fold away after a few, tests do not.

Fixed on the way, so a skill need not handle them:

- The theme reader missed a `:root` rule that followed `@import` or `@tailwind` lines (`4dec146`).
- The map was taller than the window (`5c29b72`).
- Text looked smaller in a font with small letters (`169d77b`).
- The check passed a stop or a name on the edge of its band (`d2ccc9c`).

## 2. The hooks

This was the largest difference.

- Edward has no committed hooks folder, so its installer copies hooks into `.git/hooks/`. Trippy commits its hooks in `.githooks/` and sets `core.hooksPath` to that, so git never reads `.git/hooks/` here.
- **The installer's success was false.** Run in a scratch clone, it said the map's hooks were in `.git/hooks` and that git runs them. Git ran `.githooks`. Its proof passed because Trippy's own hook answered.
- **Adding a line to an existing hook is not safe in general.** Trippy's `pre-commit` ended with "if the secrets scan passes, exit 0", so anything after it would never have run. The scan had to be turned round: stop on failure, carry on when it passes.
- The arrangement here: `.githooks/pre-commit` runs the secrets check, then hands over to `ops/map/hooks/pre-commit`. `.githooks/post-commit`, `post-merge` and `post-checkout` each hand over to `ops/map/hooks/post-commit`. `commit-msg` is unchanged. Each hands over through `sh`, so the missing executable bit does not matter.
- Trippy's hooks travel with the branch, because `core.hooksPath` is a relative path. A branch cut before the map has the old hook and is not checked. In Edward one installed hook serves every branch.
- Git runs no `pre-commit` for a clean merge, a rebase or a cherry-pick, in either repository.
- On Windows `git archive` gave the copied files CRLF. `git show` gave the exact bytes.

**The proof that worked**, with real commits in a scratch clone that was removed afterwards: an unclaimed file is refused by name; a made-up secret is refused before the map's check starts, and is refused on its own when the map would pass; a renamed file is refused with its stop and its new name; a file in a claimed folder commits and the page redraws; missing Python or a missing secrets scanner refuses with a sentence. The map's part takes 0.5 s, the whole `pre-commit` 1.0 s and the redraw 1.1 s.

## 3. Theme, fonts and size

- A colour must be a real value where the theme points. Trippy's tokens are. A project whose tokens are `var(...)` chains must point at the end of the chain.
- Trippy loads its three fonts from Google and had no files, so they were downloaded: 38,804, 37,640 and 14,820 bytes, all under the SIL Open Font License 1.1, with each licence text beside its font. Edward's own fonts folder holds no licence texts.
- One file per role means one weight for a font that is not variable. DM Mono at 500 looked heavy everywhere, so 400 is used everywhere.
- Trippy's design has its headings in Playfair Display italic at 400. The page sets 600, and calls the italic file upright. It looks right only because the file itself is italic.
- **Size needs nothing from a repository. Width does.** The browser scales each font until its small letters are equally tall. A font scaled up also runs wider, and the builder cannot read a font file, so `fit` in `map.json` says by how much. Here it is 1.18 for Cormorant Garamond and 1.10 for DM Mono.
- **To find `fit`:** build the page without it, open it in a browser and read the console. It names the number for each font. It asked for 1.18 and 1.10 here, and with them it is silent. The warning is only for fonts that run wider. For a narrower font it says nothing, and the check may then refuse positions that are fine.
- **Do that before laying out the map.** With the wrong numbers the check passed while names were drawn up to 31% wider than it reckoned. Once they were right it refused a stop, which had to move.
- `canvas` must be one unit clear of the outermost bands, because the page measures the window against it. Trippy's was ten units loose on every side. The tool could work it out from the bands, or refuse a loose one.
- Bigger text takes room from the map. At 1280 px wide the subtitle takes a row of its own.

| Window | Whole map without scrolling | With the key open | With a stop's panel open |
|---|---|---|---|
| 1920 x 950 | Yes | Yes | Yes |
| 1840 x 1000 | Yes | Yes | Yes |
| 1280 x 800 | 8 px short | Scrolls 70 px | Scrolls both ways |

## 4. Drawing the architecture

**Where the metaphor strained**

- **Opening a trip is not a journey.** It is the most used thing in Trippy, and it reads everything at once. As a line it would touch most stops and say nothing. It is a place, "The trip itself", like the front door and the database.
- **Today is a reading, not a destination.** Only the Booking line ends there, though the screen shows places too.
- **The phone is both ends.** Most journeys start on a form and end on a screen of the same app. One band would have made every line a loop, so there are two: where you begin, and your screens.
- **Outside services are drawn as stops on the way**, but the files on them are Trippy's own client code, which runs in the app. The band says where the work happens, not where the file runs.
- **A question and answer goes out and back.** Flight and place search is drawn as a detour up and down again, which costs crossings.
- **One line feeds another.** Adding a Discovery idea to a day starts a Place journey. The map does not draw that join; the words on the stop say it.
- **The AI pause is a guard, not a journey.** The dotted line fits it well. It passes only some of the things it guards; the diamond marks the rest.

**Laying it out**

- A band's title is always at its top left. A stop near it has to clear the title, the band's edge and the next stop's name, and that decided several rows.
- Trippy uses all eight colours. A ninth journey would mean merging two.
- **The check only knows the rules it was given.** The name "Exchange rates" stood 1.6 units from the top edge of its band and looked as if it were outside. The check passed it in three copies, and the agent that drew the map looked at the picture each time and did not report it. The owner saw it. The rule is now 7.5 units. It also refused "Discovery desk", which the third copy had moved only just far enough to pass.
- So look at the finished picture for what no rule covers, close up as well as whole: names near an edge, names near another line's stop, rows that crowd.

**Files, tests and words**

- Trippy has 166 test files, against 58 checks listed on Edward's stops. They hang on stops by pattern, which works, but Logistics lists 20.
- Four groups needed a ruling on where they belong: the model-comparison bench (105 files, on the Claude stop), one-off repair scripts with their own tests (off the map), old browser captures (off the map), and shared test setup (off the map).
- A test's name does not say whether it tests a one-off. One was put off the map at first and tests live behaviour.
- No check can see that a stop's words are wrong. Two were corrected only by reading the code again.
- Trippy marks decisions in two notations, `D-40-8` and the older `Plan 9 D4`, so `map.json` has its own pattern. Decisions written as prose ("owner decision 3") are not listed by the map.
- The tool cites `D-074-1` to `D-074-8`. `docs/DECISIONS.md` here says whose they are and what each rules, or the ids would lead nowhere.

## 5. Taking a later fix

Three fixes came within a day of the first copy. **Copying the files was not enough for any of them.** Each needed a change in `map.json`, and for two of the three the check passed without it. The fourth copy is the good case: the check itself refused the old data and named both stops.

The order that worked:

1. Read the recorded commit in `docs/ENGINEERING.md`, "The Map". List what changed in Edward's `ops/map/` since then.
2. Copy only those files, byte for byte, and compare each with the original by git's own hash. Never merge by hand: a repository that edits its copy cannot take the next fix this way.
3. Run the check on the old data first. What it refuses is the start of the list of what to change.
4. Read the change itself for what the check cannot see. The new meaning of `canvas` and the new font widths were both of this kind.
5. Change `map.json`, and run the check again.
6. Open the page at several window sizes. Any line in the console is a refusal. Look at the picture.
7. Add any new decision id to the repository's own list, and record the new commit.

A tool with a version, a list of data changes for each version, and a check that refuses old data would take steps 1, 3 and 4 off the reader.

## 6. How long it took

- Reading Trippy for the proposal: about 4 minutes, by an agent, with an engineering guide that already described the architecture.
- First complete `map.json`: about 4 minutes after starting the copy.
- First passing check: about 5 minutes. The first layout had 6 refusals, all names or lines touching.
- Refining the layout and words: about 3 minutes more.
- Hooks, guide, proof and browser checks took longer than the map.

These are an agent's times. The owner decided once before drawing, on the lines and bands in words. **After that, each look on the owner's own screen found something that had passed every check:** a map that needed scrolling, then text too small to read, then a name on the edge of its band. Plan for more than one look before calling a map done.

## 7. What a skill should do

**Find out first, and say what it found**

1. Whether `core.hooksPath` is unset, global or set to a folder in the repository, and whether a hook manager is in use.
2. What an existing `pre-commit` does, and every line where it can exit 0 early.
3. The stylesheet and the block that hold the design tokens, and whether each value is a real colour.
4. The fonts: files in the repository, or loaded from elsewhere, and under which licence.
5. How decisions are marked in code, and in how many notations.
6. Where tests live, what runs one of them, and how many there are.
7. Where the engineering guide and the decisions list are.
8. Whether `.gitattributes` keeps shell scripts at LF, and whether `python` is on the path git gives a hook.
9. Whether the repository is public, before anything is put in a stop's words or a picture.
10. Whether a map is already there, and which version of the tool drew it.

**Ask the owner, in words, before drawing**

1. What travels through the product, in at most eight journeys.
2. Where each journey starts and ends, and whether those are the same place.
3. What is used by nearly everything, and so is a place and not a line.
4. Which steps deserve the symbol. Here it is "asks Claude".
5. Whether fonts may be downloaded and committed.

**Then, in this order**

1. Copy the tool and record its version.
2. Set up the theme and fonts, and take each `fit` from the console.
3. Write the data file, with every tracked file on a stop or off the map with a reason.
4. Lay it out until the check passes, and set `canvas` one unit clear of the bands.
5. Look at the page in a browser, whole and close up, at several window sizes, with the key and a panel open. The console must be silent. Wait for the panel's 0.2 s slide before reading it or taking a picture: checking sooner reported two failures that were not there.
6. Join the hook to what the repository already has. Prove it by making it refuse a commit in a scratch clone, and check that the refusal came from the hook it installed.
7. Write the guide's section: what to do when a commit is refused, the version of the tool, and that the tool is not edited here.
8. Stop for the owner's look.

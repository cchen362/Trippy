# The co-pilot as it is, and what to do about it

**Date:** 2026-12-31, at `ad2530a`. Read from the code and looked at in the running app at 375px and 1280px, on a scratch server with an invented trip and no model call.

**Status:** the owner accepted the direction and the order on 2026-12-31 (Plan 47, D-47-29). It gets a plan of its own after Plan 47 W5, and that plan starts with a mockup of parts 2 and 3. Nothing here is built.

## In plain language

The co-pilot is used rarely: 13 questions in its first eight months on production, 10 of them from Plan. The likely cause is that it is not useful enough at the moment it is needed, more than how it looks. A new look alone gives a nicer chat that still cannot tell which stops are close together.

## Findings

**1. It cannot see what it needs.**
- `copilotTripContext` (`backend/src/services/copilotTools.js`) sends a stop's title, type, time and note. It leaves out the pin, the duration and the best time, though the instructions speak of durations and best times.
- So "How should I order the 4 untimed stops?", which is one of its own suggested questions, is answered from general knowledge, without knowing distances.
- It is not told about saved places. Today that is a ruling (D-45-3), so changing it is the owner's decision. A booking's conditions are kept out by D-37-7 as well.
- An assistant connected over MCP can read saved places and conditions and change a booking. Trippy's own co-pilot can do none of these.

**2. Its suggestions are hard to judge** (`frontend/src/components/copilot/MutationPreview.jsx`).
- A proposal of 14 places is a card 1,070px tall in a 332px window, with Apply at its end. Each row repeats its day, and there is no heading per day.
- Moving a stop inside its day reads "Move Praça do Comércio to 13 Thu", which is the day it is already on. The new order is never shown.
- The conversation says "Day 2" where the card says "13 Thu".
- Apply shows only "Applying…". The route answers once, at the end, and a large proposal takes long enough to matter: 26 seconds for 23 stops with their places already looked up (F-47-8), against the tunnel's limit of 100 silent seconds. Nothing then leads to the day that changed.

**3. It waits for a question.**
- `deriveCopilotSeeds` reads only the days and the bookings, so its suggested questions are the same on every screen. Today offers planning questions.

**Smaller things**
- The message box is a one-line `<input>`; a pasted text shows only its end.
- Lists in a reply show as lines that start with a dash (`renderMarkdown`, `CopilotMessage.jsx`).
- A co-pilot stop has no place name of its own, so "Dinner at Cervejaria Ramiro" is searched as a whole phrase and gets no pin: 10 of 23 stops had one (F-47-9). `MCP_RULES` already has `locationQuery`.
- For a pasted list it searched Discovery to no use, and said the stops had no pins (F-47-7).
- On a desktop the sheet covers the middle of the plan it talks about.

## Direction, in this order

1. **Let it see the trip:** where the stops are, how long they take, and, if the owner rules so, what is saved. With the place name on `add_stop`. Any change to its instructions or context moves every reply, so it is measured with the 20 scenarios of `backend/scripts/modelEval/copilot.mjs`, before and after.
2. **A suggestion that can be judged:** grouped by day, the day shown as it would look, Apply always in reach, progress while it applies, and then the day that changed. With a message box of several lines, and real lists.
3. **One-tap jobs where they are needed,** each ending in a preview: "Order this day" and "Fill this day from Saved" in Plan, "What's next nearby?" on Today. The conversation stays for everything else.

## Rulings that stand

Preview and an explicit Apply, no undo, a proposal applied as a whole, bookings' own stops untouched, no motion the person did not start, a bottom sheet with one button (`docs/DECISIONS.md`, "Co-pilot v1"), D-30-8, D-30-9, D-40-37 and the AI lock (Plan 43). A one-tap job in Plan or Today adds something permanent to a screen, which the co-pilot's first design avoided, so its place needs the owner's yes on the mockup.

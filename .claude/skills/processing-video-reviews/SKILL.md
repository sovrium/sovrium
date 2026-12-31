---
name: processing-video-reviews
description: Use when handed a recorded review of the operator console or a demo template — a `reviews/<date>/review.md` findings table on the reviewer's machine, or the folder holding it — to turn into verified work. Triage by severity, re-verify every row against the live app (the recording describes a past state), fix the rows routed to the surface pilot, forward the rest with their evidence, and report each row's outcome. Not for producing the transcript (that is `scripts/dev/analyze-review-video.sh`), nor for a business app's reviews, which live in its own repository.
argument-hint: '<path to review.md or its reviews/<date>/ folder>'
---

# Processing video reviews

A `review.md` is a findings table distilled from a screen capture the reviewer narrated. It is a plan
input: step 1 of the surface loop starts from it instead of from a blank audit. The convention
(how to record one, folder layout, table columns) is `docs/user-stories/REVIEWS.md`; read it once,
this skill does not restate it.

**A review folder is local working material.** It sits on the reviewer's disk, in a `reviews/<date>/`
folder beside the surface's stories, where `.gitignore` keeps all of it out of the repository. So a
fresh clone or worktree has none, and there is nothing to process until somebody records one
(`REVIEWS.md`, "Two ways to make one") or hands you the path of theirs. What lasts of a review is what
its findings become: a config fix, a criterion and its spec, a decision, an issue.

**Whose work.** Acting on a review is `product-surface-pilot`'s (it owns the surfaces the rows are
about and holds the live loop). A main session handed a review routes it: delegate to that agent
with the review path and nothing else decided. The skill does not fork into the agent by itself,
because the work is not a self-contained read: it edits, delegates steps 2 to 4 of the loop, and
reports back to whoever holds the conversation.

The review path for this run: `$ARGUMENTS`

## 1. Check the folder can be worked

Read the review folder where it is, by the absolute path you were given. It is gitignored, so it is
absent from a fresh worktree and never needs copying into one: only its findings do.

| Found | Do |
|---|---|
| `review.md` with filled rows, `transcript.srt`, `evidence/` | Proceed. |
| No `transcript.srt` (the pipeline skips it when no whisper model is present) | **Stop.** Report that the folder needs `bash scripts/dev/analyze-review-video.sh <video> <console|template> <surface> [date]` re-run with a model available. Never transcribe, never run ffmpeg or whisper yourself. |
| `review.md` still carrying the generated empty row | Not distilled yet, so not a plan input. Surface that and ask. If told to distil it, work from `transcript.srt` and `frames/` and write only inside that review folder. |
| A behaviour-capture folder (`index.md`, `manifest.json`, `behaviour.md`, a `State` column, shot ids instead of `mm:ss`) | Same procedure; a row's citation is its shot id, and a row contradicting `behaviour.md` is re-checked before it is planned. |

## 2. Read it

1. The summary, then the table, top to bottom.
2. For every row, open its evidence frame by absolute path and read the transcript around its
   `mm:ss`. The row's wording is a distillation; the frame and the narration are the evidence.
3. Note the surface each row is on: the operator console (`as-business-admin/admin/console/<area>`)
   or a template (`template-apps/<slug>`).

## 3. Triage

- **Order by severity**, highest first. Severity drives the plan's order, nothing else.
- **Split by the `Agent` column.** `product-surface-pilot` rows are yours. `product-specs-architect`
  rows need a capability, a criterion or a spec: they become delegated work at step 2 of the loop,
  never a hand fix.
- **The `Proposed action` is a proposal.** `needs spec` there routes the row to
  `product-specs-architect` even when the symptom looks cosmetic.
- **A row of yours whose fix needs an `AppSchema` option that does not exist** is a Core Product
  Update Gate trigger: re-route it and stop for sign-off. Never widen your scope to absorb it.

## 4. Re-verify every row live, before spending work on it

The narration describes the surface on the recording date; commits may have landed since. Boot the
surface (`app-preview` skill) and check each row against the running app, in your worktree. Each
row ends in exactly one outcome:

| Outcome | Means | In the report |
|---|---|---|
| **Reproduces** | Still true today | Planned and worked |
| **Already fixed** | Was true, is no longer | Marked already-fixed, with what you saw; never re-fixed, never dropped |
| **Not reproduced** | You cannot make it happen | Marked not-reproduced, with what you observed instead, so the next pass does not re-litigate it |

Only rows that reproduce earn work.

## 5. Plan and act

1. One plan step per reproducing row, in severity order, each carrying the row number, its
   `evidence/NN-*.jpg` and its `mm:ss` (or shot id). A step that lost its citation has lost what
   made it verifiable. The citation belongs in the plan and the report: a story, a spec, a commit or an
   issue says "a recorded review" and states the finding in full, never a path a reader cannot open.
2. **Your rows**: fix them in the surface's medium, inside step 1 of the loop (`src/admin/config/**`
   for the console, the template's overlay for a template, `src/presentation/islands/admin/**` for
   console chrome polish only). Re-check the row live once fixed.
3. **`product-specs-architect` rows**: forward each with its citation AND the review folder path
   intact, in the step 2 brief. Do not restate the finding in your own words without the citation.
4. The rest of the loop (steps 2 to 5) runs as for any surface change.

## 6. Nothing of the folder is committed

- Not the capture, not the transcript, not a frame, not `review.md`. The whole folder is ignored:
  never `git add -f` any of it, and never edit `.gitignore` to let it in.
- A picture a story or an issue really needs is a new capture of seeded demo data, never a frame of
  the recording.
- **Never refresh a review.** It is a dated record: copy quoted in a row is the evidence of what the
  surface said that day, even after the copy changed. Outcomes go in your report, not into the
  table.
- A run of Impeccable or `design:review` that did not come from a video never starts a
  `reviews/<date>/review.md`.

## 7. Report

One line per row, in table order, so the next reader can replay any of them:

| # | Outcome | Evidence | What was done | Owner / commit |
|---|---|---|---|---|
| 3 | reproduces → fixed | `evidence/03-empty.jpg` · 03:05 | empty state rewritten in the console config | product-surface-pilot, `<sha>` |
| 4 | forwarded | `evidence/04-export.jpg` · 04:12 | needs an export action | product-specs-architect, step 2 brief |
| 5 | already fixed | · 05:40 | label already reads "Runs" on today's build | — |

Label each verdict's provenance (verified live by you, or reported to you).

---
name: adding-a-tool-template
description: Use when a router takes a new template from nothing to shipped and ready - a job people do in a SaaS category (a CRM, prospecting, invoicing, social media…), named for the job and built from what three to five tools have in common - or re-audits a template's category coverage record after the tools changed. Sequences the phases (admission, category study, coverage record, go/no-go, one import adapter per tool, stories and specs, engine gaps, overlay build, the ready-to-use bar, release and demo), names each phase's owner, what may run in parallel, and the exit check that opens the next. Not for building or polishing one template (building-template-apps).
argument-hint: '<job slug> [reaudit]'
---

# Adding a template

The router's programme for one template: `$ARGUMENTS` is its slug, then `reaudit` for the second
mode. The slug is **the job its user would say aloud**, in one or two plain words (`crm`,
`invoicing`): never a vendor's name, never "alternative". The method each phase applies lives
elsewhere; this skill only orders the phases, names who runs each one and says what must be true
before the next starts. Read the method where it lives, never from here:

- the naming and catalogue rules, the category study, the coverage record and its figures, the go or
  no-go, the ready-to-use bar: `docs/user-stories/template-apps/README.md`
  ("the README" below);
- the build of the template itself: the `building-template-apps` skill;
- the lane mechanics: the `briefing-a-lane` and `integrate-lanes` skills,
  `.claude/rules/parallel-gates.md`.

What each phase's lane is told, as a task sentence for `briefing-a-lane`:
[`references/phase-tasks.md`](references/phase-tasks.md).

**Anyone can run it**, with public pages and their own notes: `template:new` lays the notes and
`coverage:figures` checks them. From outside, start with the `contribute` skill. Without subagents, play
one role at a time: a phase's owner is a role, whose prompt is `.claude/agents/<name>.md`. Only the
maintainer gives the answer at phase 3, the ready mark, the release and the demo.

The template is an **original app for the job**, built from Sovrium's own blocks for a fictional
business. It takes from the study the jobs, the features and the problems people report; it never
reproduces a tool's screens, layout or wording (`building-template-apps` §2). Every brief of this
programme says so.

## The router's binding lines, as checks

- [ ] The router writes nothing: every phase that writes is a lane of the phase's owner, in its
  own worktree. The router reads, runs dry runs, briefs, merges, reports.
- [ ] At most **4** lanes at once; count the running agents before every launch.
- [ ] Every lane is briefed with `briefing-a-lane` (`GATE MODE: lane`) and merged with
  `integrate-lanes`; the heavy gates run once, on the integration branch.
- [ ] **Studies read public sources only, never signed in**: no account, no trial, no customer's
  workspace, no screenshot. Chrome is serial: one lane at a time drives the browser, signed out. A
  page that asks for a sign-in, shows a captcha or refuses the reader is recorded as unread, never
  worked around. A build lane never loads the Chrome tools.
- [ ] **The study, the coverage record and the library index are working notes**, no part of the
  change: they sit in a folder of yours outside any checkout of this repository, **the notes folder**
  (the `--out` of `template:new`). The index is `library.md` at its root, one line per template
  studied; start it if there is none. Nothing committed here cites a row of them: the router pastes
  into each brief what its lane needs.
- [ ] **The figures measure Sovrium, never a tool**: how much of what the category's tools have in
  common the engine, then the template, covers. They decide what to build. No named tool is given a
  score. A template, a catalogue entry, a manual page or a commit message carries the template's own
  feature list, and an issue the request in words: never a percentage.
- [ ] **No vendor's name** in a slug, a title, a catalogue text, a gallery label or a demo host. It
  appears as an import fact only.
- [ ] Every DEC, story and spec id comes from `bun run ids:next`.

## Mode 1: a new template

### Phase 0. Admission (router, read-only)

A template exists when `sovrium import` reads a named tool where people really keep that job's data
(the README's catalogue rule). List the three to five tools of the category, then check for each, from
its public documentation, that it has an API or an export a customer can read with their own
credentials, and that it carries the structure and the records.

- **At least one can be read**: the category is admitted. The others stay in the study; a tool that
  cannot be read gets no adapter and the record says `Import` `no`.
- **None can be read**: **stop**. No study, no scaffold; the CSV import alone does not admit a
  template. Report it to the maintainer. A feature worth having (a view, a flow) goes on its own to
  `product-specs-architect` as a platform request.

Also check that no existing template does this job: then the tool is a new import source for that
template (its adapter, its overlay's `importFrom`, its own entry in `template.yaml`'s `migrate`), not a
new template.

**Then lay the scaffold**: `bun run template:new <job-slug> --tools <key,key,key> --archetype
<archetype> --category <category> --out <notes folder>`. It writes the study's skeleton and a
draft coverage record under `<notes folder>/<job-slug>/`, refuses an `--out` inside a checkout of
this repository, and prints the pending list, import adapters included.

Exit: the slug is a job; three to five tools named, each with its verdict on reading; the default
template of each tool settled; the archetype chosen (the main object is a table, a form or a
workflow).

### Why this order

The study and the frozen inventory read the tools only, so they need nothing of Sovrium. Grading
needs the engine, and is done once, at one commit. The go or no-go comes before the adapters, because
they are the longest work and a no-go must cost none of it; an adapter may start earlier when the
tool already has a default template, or when the maintainer has asked for it by name. The template is built after the engine gaps it relies on, and taken
to the bar after the adapters, because the bar is checked on imported data.

### The phases

| # | Phase | Owner | Runs beside | Exit check |
|---|---|---|---|---|
| 1 | Category study, §0 to §13, "problems users report" included | `product-surface-pilot`, scout mode of `building-template-apps` (§6), in the notes folder | nothing else that uses Chrome | complete by the README's bar; every source with its date; no account used |
| 2a | Coverage record: tools, sources, problems, core jobs, then the frozen inventory | `product-specs-architect`, in the notes folder | the next template's phase 1 | 40 to 150 rows, five to seven core jobs, a freeze date, nothing about Sovrium read |
| 2b | Grading and figures | `product-specs-architect` | — | every row graded at one commit; the figures recompute; the library index has its line |
| 3 | Go or no-go | router, then the maintainer | — | below |
| 4a | Pin each tool's API contract and the fake vendor routes | `repo-toolchain-architect` (`scripts/baselines/import-sources/<tool>/<version>/`, the E2E harness) | 5, 6 | a contract folder per tool, with `manifest.json`, `facts.md`, `samples/` |
| 4b | One import adapter per tool: `sovrium import --from <tool>` | `product-specs-architect` (stories under `docs/user-stories/as-developer/cli/import/`, RED specs in the home file of `specs/cli/import/`), then `spec-implementer` (code and the `cli-import*.docs.md` fragment, same GREEN commit) | 5, 6 | import specs GREEN, a second import adding no duplicate included; the fragment says what is imported and what is only reported |
| 5 | Stories and specs: the storyline, one story per core job, then the rest by area | `product-specs-architect` (README, "Stories of a template") | 4, 6 | `bun run progress --strict`; spec id uniqueness; every core job has its criteria |
| 6 | Engine gaps accepted at phase 3 | `product-specs-architect` (platform story, decision, schema, RED specs), then `spec-implementer` | 4, 5, one lane per gap family | specs GREEN; the rows regraded |
| 7 | Overlay build, catalogue row included, **core jobs first** | `product-surface-pilot` (`building-template-apps` §1 to §7); each RED criterion it wires loses its `.fixme` in the same commit | after 5 and 6 | its acceptance list, job by job; then the record regraded (`Template`, `Works`, `Import`) by `product-specs-architect` |
| 8 | The ready-to-use bar, checks 1 to 11 | `product-surface-pilot`, live, on a realistic import of each tool | after 4 and 7 | the README's checklist, each line with its proof; the ten standard requests tried on every AI route and their table written by `product-specs-architect` |
| 9 | The unassisted trials (check 12) and the ready mark | the maintainer finds the people; findings through the `processing-video-reviews` skill | — | what stopped anyone is fixed; the maintainer gives the mark |
| 10 | Integration, release, gallery, demo | router (`integrate-lanes`); `release-manager` (the release that carries it); `product-surface-pilot` (the website: its gallery, its pages for people leaving a named tool) | 8, 9 | the slug in `sovrium templates` of the released binary; the demo answering at `<slug>.demo.sovrium.com` |

A template may ship at phase 10 before phase 9 is done. Without the mark the desktop app's
"Start from a ready-made app" door does not show it, and it stays available from the command line. The
mark is the template's line in the `ready` list of `catalog.yaml`, added on the maintainer's word once
the trials are reported. A new host or DNS name for the demo is the maintainer's to create, never an
agent's work.

**An adapter never merges alone.** The catalogue sets `requireFetchOwners: true`: once an adapter
adds a fetch source, `bun run build:templates` refuses it until exactly one overlay claims the tool in
`importFrom`, and it refuses an `importFrom` the import does not read. So each adapter merges together
with the overlay that claims it, on one integration branch: the existing template's, when the tool
feeds one, or else a minimal overlay of the new template (its `overlay.yaml` claiming
`importFrom: [<tool>]`, its `template.yaml`, its slug in `catalog.yaml`'s `order`). Either way
`template.yaml` gains the tool's own `migrate` entry, or the generator refuses the claim. Ask
`product-surface-pilot` for it while phase 4 runs. The template's other tools join that same list as their adapters land.

### Phase 3. The go or no-go

Read the figures off the graded record. The template does not exist yet, so the score it can reach is
its **Engine coverage**. Check the arithmetic before believing a projection: closing a gap adds the
row's `Weight` when it goes from `N` to `F`, half of it to or from `P`, over the same total; an
`extra` row closed moves no score, whatever its weight.

Report to the maintainer on one page, in the README's order ("The go or no-go"): the score and
the projected score; the core jobs that can work today and those that cannot; the missing features
worth closing, heaviest first, each with the problem it answers and its cost in lanes; every
`promise` row, its decision and what the app does instead; the duties the template can hold and those it cannot yet;
what will stay missing and who should not choose the template; what each import will and will not
bring; a recommendation, among **go**, **go once the named gaps are closed**, and **no template**.

**From outside**, that page stays in your working notes. What goes to the template's issue is the request
itself, in words: what the template is for, the jobs it covers, the gaps it would need closed, and no
percentage. The maintainer decides on it.

No percentage decides alone, and none is a pass mark. **A core job the engine cannot carry is never a
plain go**, however high the score. Nothing of phases 4 to 7 starts before the maintainer's written
answer, except an adapter allowed earlier by "Why this order".

### Lanes at a glance

Wave A: 1, then 2a and 2b (one lane at a time; a second category's study may run beside 2). Wave B,
after the go: 4a, 5 and up to two gap lanes of 6. Wave C: 4b, one lane per tool, beside 6. Wave D: 7,
then 8. Merge each wave with `integrate-lanes` into the programme's integration branch before the next
starts, and cut the next wave's lanes from it (`--base chore/integrate-<slug>`). `main` moves once,
at the end (`.claude/rules/parallel-gates.md`, "Merge once").

## Mode 2: `reaudit`

The tools change and so do people's problems; the record must follow.

**When.** Each coverage record is due **180 days after its last audit**, and at once when a studied
tool ships a change that touches a core job. The last audit is read from the record, never from prose:
it is the oldest `Read` date of its `sources` table. Without the notes of a template there is nothing to
re-audit yet: lay them (`template:new` accepts a slug already in the catalogue) and run phases 1, 2a and
2b, which give the record this mode starts from.

**The procedure**, one lane of `product-specs-architect` per record, in the notes folder; Chrome,
signed out, only for a source listed as `unread`:

1. Re-read every source and stamp its new `Read` date; add a source a tool now publishes. Re-read the
   problems too: a frequency may have moved.
2. Add a row for each feature the sources now name and the table lacks, numbered after the last id of
   its area; never renumber. Correct each row's `Tools`: that is what moves `Weight` and `Scope`. A
   feature no tool has any more and no problem asks for is `withdrawn`, never deleted.
3. Grade the new rows and regrade the changed ones, at one commit for the whole pass.
4. Recompute the figures. The commit message of the notes, or the report below when their folder is under
   no version control, names the rows, why they moved, and the figures before and after. The record keeps
   no log.
5. Correct the template's line in the library index.

Exit: **every core job still reads `Y`** and no `shared` feature of the new inventory is missing
without an answer from the maintainer. If a job broke, or the score fell because the category moved,
open phase 3 for the new and regraded rows only, then 5 to 7 for that delta. A template whose core job
broke loses its ready mark until the job works again.

## The report to the maintainer

At the go or no-go, at the end of the bar and at the end of a re-audit: the template, the figures
before and after, the core jobs, what moved and why, the options, and what each running lane is doing.
No row-by-row dump: give the record's path, or paste the rows the decision rests on. The figures are
the category's, never one tool's; from outside they stay in your notes, as at phase 3.

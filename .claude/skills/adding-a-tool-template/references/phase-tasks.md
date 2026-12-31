# Phase tasks

The task sentence to hand `briefing-a-lane` for each phase of the programme, with what the lane
reads first and the exit it reports. `<slug>` is the template's slug, the job (`crm`); `<tools>` the
three to five tools of the category; `<tool>` one tool's key, as `sovrium import --from` names it;
`<Tool>` its name; `<notes>` the category's folder of working notes, `<notes folder>/<slug>/`, which
`template:new --out` laid outside this repository and whose full path the router gives. Each sentence is the "The work" of a
brief; the skill writes the rest (worktree, bans, peers, gates, report). Every brief that reads or
builds the template carries two lines: the template is an original app for the job, never a
reproduction of a tool's screens, layout or wording; and in what is committed a vendor's name appears
as an import fact only, and no coverage figure at all.

"README" is `docs/user-stories/template-apps/README.md`.

| Phase | Owner | Task sentence | Reads first | Reports |
|---|---|---|---|---|
| 1 | `product-surface-pilot` | Write the study of the `<slug>` category (`<tools>`) in scout mode, `<notes>/study.md`, sections 0 to 13: the job and the words people use, the objects, views and daily flows the tools share, and the problems users report, in your own words with a rough frequency, never a quote or a name; public sources only, signed out, a page at a time; list as unread any page that asks for a sign-in, shows a captcha or refuses you; no screenshot, §2 in words. | `building-template-apps` §6; README "The category study" | sections written, sources read and unread, five to seven candidate core jobs, the problems by frequency, open questions |
| 2a | `product-specs-architect` | Lay `<notes>/coverage.md` in the README's shape as a draft, fill its `tools`, `sources`, `problems` and `jobs` tables from the study, then freeze the inventory (columns `ID` to `Problems` of `features`) before reading anything about Sovrium; remove the `<!-- coverage:draft -->` marker at the freeze. | README "Its shape", "How a feature is weighed"; the study | rows per area, freeze date, the core jobs, the tools an import can read |
| 2b | `product-specs-architect` | Grade the `<slug>` coverage record at one commit of the engine, derive `Weight` and `Scope`, compute the figures, write §7 (the promises, the duties, what to close with its cost), and write the template's line of `library.md`, at the root of the notes folder. | README "Grading", "The figures", "The library index" | the figures, the core jobs the engine cannot carry, the missing features heaviest first, the `promise` rows, the duties not met, `unrecorded` gaps |
| 4a | `repo-toolchain-architect` | Pin `<Tool>`'s API contract under `scripts/baselines/import-sources/<tool>/<version>/` from its public documentation (manifest, facts, samples in the exact envelope) and add the fake vendor server's routes for it. | `scripts/baselines/import-sources/README.md`; the study's §11 | the folder, the routes, the facts left UNVERIFIED |
| 4b (specs) | `product-specs-architect` | Write the user stories and RED specs of `sovrium import --from <tool>` against the pinned contract: what is imported, what is only reported, custom fields kept, a second import adding no duplicate, a report in plain words; in the home file of `specs/cli/import/` for its kind; draft the `cli-import*.docs.md` delta in the hand-off. | `docs/user-stories/as-developer/cli/import/README.md`; the study's §3 and §11; the contract | ids, RED reasons, the Manual Delta Draft |
| 4b (code) | `spec-implementer` | Turn the `<tool>` import specs GREEN, landing the fragment delta in the same commit. | the hand-off above | specs GREEN, fragment path |
| 4b (overlay) | `product-surface-pilot` | Claim `<tool>` in the `importFrom` of its default template and write its own `migrate` entry in `template.yaml`, adding a minimal overlay of `<slug>` when that template does not exist yet (its `overlay.yaml` and `template.yaml`, `<slug>` in `catalog.yaml` `order`; no pages), so the adapter can merge. | `scripts/build/template-sources/README.md` | `bun run build:templates` green with the adapter merged |
| 5 | `product-specs-architect` | Write the `<slug>` stories and specs: the storyline, one story per core job walked on the demo and on imported data, then one per area of the rest; write the ten standard requests, four of them specific to the job. | README "Stories of a template", "The ten standard requests" | criteria GREEN and RED per story, the ten requests |
| 6 | `product-specs-architect`, then `spec-implementer` | Close the gap `<capability>`: platform story, decision, schema, RED specs; then GREEN; then regrade its rows in the record. | the row, pasted by the router | specs GREEN, rows regraded, figures before and after |
| 7 | `product-surface-pilot` | Build the `<slug>` template as an original app for a fictional business, the core jobs first, each with no dead end, then the other covered features, from Sovrium's own blocks and in the words of the study's §7, English and French; write its public feature list with no vendor name. | `building-template-apps` §2 and §7 | the acceptance list job by job, the RED criteria left |
| 7 (record) | `product-specs-architect` | Regrade `Template`, `Works` and `Import` of the `<slug>` record on the built template and recompute the figures. | README "Grading" | the figures before and after |
| 8 | `product-surface-pilot` | Take `<slug>` through checks 1 to 11 of the ready-to-use bar, live, on a realistic import from each tool it is the default of, in English and in French; try each of the ten standard requests on every AI route. | README "The ready-to-use bar" | the checklist with a proof per line, the request table with `fail` and `not run` shown, three or four requests to suggest in the chat |
| 9 | `product-surface-pilot` | Process the recorded trials of `<slug>` and fix or route what stopped anyone. | the `processing-video-reviews` skill | what stopped whom, fixed or routed |
| Re-audit | `product-specs-architect` | Re-audit the `<slug>` coverage record: re-read its public sources and problems, add and withdraw rows, correct `Tools`, regrade the rows and the duties at one commit, recompute. | README "Keeping it current" | figures before and after, the core jobs, the rows and duties that moved |

A phase that finds an `AppSchema` option missing stops for sign-off, as every surface loop does. A
lane never edits a file of another phase's owner: it names the finding in its report and the
router routes it.

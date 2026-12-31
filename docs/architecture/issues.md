# Issues (detail)

The detail of the issues rule, read on demand. Its binding core, the part that loads when you
work on the issue tooling, is [`.claude/rules/issues.md`](../../.claude/rules/issues.md): what is
a public issue (§1), the security fork (§2), the binding lines of filing, commenting and bulk changes,
the routing table for picking up (§6), and one binding paragraph each for labels and the roadmap.
The filing procedure itself is the `filing-an-issue` skill. This page keeps what left the rule
on 2026-12-04, under the rule's section numbers, so the rule fits its budget
(`docs/architecture/patterns/harness-context.md` §3). Decision record:
[ADR-048](decisions/048-github-issue-taxonomy.md).

## 2. The security fork: one package name, desktop shell included

Every advisory names the package `sovrium` (ecosystem `other`), and a vulnerability in the desktop
shell (`desktop/`) is no exception (founder ruling, 2026-12-22). The release check compares the
running version with the published advisories of that package name only
(`src/domain/kernel/identity/release-status.ts`), so an advisory filed under another name, such as
`sovrium-desktop`, would never reach anyone.

The cost is that the check has no notion of a desktop-only advisory: a server in the affected range
reports it as well. The summary therefore starts with `Desktop app:`, which is what a server
operator reads first and can set aside. The shell and the engine share one version number, so the
affected and patched ranges are written as for any other advisory. The desktop half of the check is
[ADR-036 A6](decisions/036-desktop-app-local-development-environment.md#a6-2026-12-22--the-desktop-shell-may-ask-its-bundled-engine-for-the-release-status-amends-a5-and-d8).

## 3. Filing: how the dedupe classifies a hit

`scripts/dev/file-issue.ts` repeats the dedupe search and classifies
every hit (`classifyMatch`): **signature** (the same `[sig:<8 hex>]`), **near-identical** (the
same title once case, punctuation and signature are dropped, or a word-set Jaccard of 0.9 or
more) or **unrelated** (anything else, however many words it shares). Only a signature match is
proposed as the home of the report, and even then a comment is posted only by
`--apply --comment-on <N>`, where `<N>` must be one of the open hits; `--apply` alone always
files a new issue. A near-identical hit is reported, never commented on. `--new` files a new
issue whatever matched.

History: until 2026-10-23 the first open hit received the report as a comment, and three reports
of one release cut landed on unrelated issues.

The script sets the Type and the labels in one call. It always adds `source:agent` and renders the
body exactly as the form would.

A signature match is a strong hint, not proof. `computeErrorSignature`
(`src/domain/kernel/url/issue-report-url.ts`) hashes the error class and the top three in-repo
stack frames, never the message, so two unrelated validation failures raised at the same place
share one. Compare the messages before commenting on the existing issue or closing a duplicate.

## 4. Commenting: posted once

Every comment the scripts post (comment mode, the comment on an open duplicate, a relabel row's
`comment_file`) ends with a hidden marker, `<!-- sovrium-comment:<sha256 of the normalised text> -->`
(`scripts/lib/issue-comments.ts`). Before posting, the script reads the issue's comments and
writes nothing when one carries that marker or has the same text (line endings and outer
whitespace ignored; the second test catches comments posted before markers existed). The dry
run prints "already posted".

## 5. The relabel CSV

Columns, the order of a row's steps and the re-apply behaviour
are documented in the header of `scripts/dev/relabel-issues.ts`, which is their one home. What
it does not say:

- **Every text a row posts** (`new_title`, `body_file`, `comment_file`) gets the same scrub as a new
  issue.
- **A fully applied row** prints `already conforms` in the dry run, plus
  `already a sub-issue of #N` or `comment already posted` for the steps it skips. A `sequence` cell
  that starts with `after-decision` (`after-decision: <note>` included) is refused under `--apply`.
- **`--draft-legacy` after a sync.** `issues:sync-labels` renames a legacy label with exactly one
  target in place (`config` → `feature:config-option`), so a draft run after a sync without
  `--prune` would no longer see it. The draft therefore also matches a renamed target, but only on
  an issue with no Issue Type yet: a typed issue was triaged, and its `domain:docs` is a choice
  rather than a renamed `documentation`.

## 7. Labels and the triage workflow

- **Syncing.** The labels are synced by `bun run issues:sync-labels` (dry run by default; `--apply`;
  `--prune` deletes undeclared labels and runs only after the issue cleanup).
- **Archived labels.** A label under `archived:` in `labels.yml` is history: the sync never creates,
  edits or deletes it, `--prune` included, and never reports it as undeclared. The section is empty
  today. An archived label may not also be an active one or a `legacyMap` entry (`Issue Taxonomy
Drift`).
- **The triage workflow.** `.github/workflows/issue-triage.yml` reads a form-shaped body
  (submitted by the form or pasted through the API): a heading only one form asks sets the Type
  when none is set (`### Kind of bug` → Bug; `### Existing schema node`,
  `### Why existing pieces are not enough`, `### Primitives it assembles` → Feature plus that
  form's `feature:` kind; `### Definition of done` → Task), and `### Domain` / `### Kind of bug`
  give `domain:`/`bug:` from the first listed value of the answer (`accessibility, pages` →
  `domain:accessibility`; aliases such as `i18n`, `a11y`, `auth` are mapped). It never replaces a
  Type or a label already on an axis, tags `source:ai-drafted`, and comments once when a Type,
  `domain:` or kind is still missing, saying what a maintainer completes and which Agent brief
  fields the reporter can add. A `status:ready` issue filed by `file-issue.ts` keeps its status:
  the workflow adds `status:needs-triage` only when an axis is missing.
- **Who marks an issue ready.** The same workflow runs when `status:ready` is applied, and asks
  GitHub which permission the account has on the repository. Without `admin`, the label is removed,
  `status:needs-triage` is put back, and a comment says why, once per issue. See §10.

## 8. The roadmap board

A public GitHub Projects (v2) board, "Sovrium Roadmap", shows what is coming next and what
shipped (ADR-048 A2, D10 to D12).

- **Source**: GitHub `sovrium/sovrium` issues only. Never a security advisory.
- **One field, Target**: `Next release` or `Later`. Never a version-named milestone.
- **Status comes from the `status:` labels**, through label-filtered views; there is no Status
  field, no "In progress" column, no Priority or Effort field. The built-in workflows add new
  items to Todo and move closed ones to Done.
- **Views**: Roadmap (features by Target), Bugs (by `domain:`), Recently shipped (closed).
- **Writes**: `issue-triager`'s standing write (e) only. Issues close at publish through
  `Closes #N`, and the board follows.

## 9. Judging a report

- **Reproduce on the reporter's conditions** before calling a report not reproducible, or already
  covered by a green spec: their database engine, their languages, their field types. Most specs
  run on PostgreSQL, while `sovrium start` without `DATABASE_URL` uses SQLite, where dates and JSON
  come back as text. Once it reproduces, remove fields one at a time to find the real trigger.
- **Several differently named errors from one instance within a second** usually have one cause: a
  starved connection pool. File one issue and look for the unbounded fan-out behind it
  (`docs/architecture/patterns/bounded-database-fan-out.md`).
- **A reply that recommends a config key** is checked against the latest released tag, not only
  `main`: the reporter runs the release.
- **A crash report whose error is a refusal** (a 400, or a constraint a user's write violated)
  should not exist: the engine reports only its own faults (`isOperatorActionable`,
  `src/infrastructure/telemetry/telemetry-sink.ts`). Read the reporter's version first. On a
  current release it is a regression of that filter, not a defect of the route in the stack.

## 10. Accepting an issue someone else wrote

An agent acts on the text of a `status:ready` issue, and anyone can write an issue. The label
alone does not protect the text: its author can edit the body after the label was applied, and the
label stays. So one rule, in `scripts/quality/check-ready-issue.ts`, compares two people: **whoever
last wrote the body must be whoever last applied `status:ready`.** A second one says who that may be:
the triage workflow keeps the label only when an account with the `admin` permission on the
repository applied it. GitHub answers for both, so no name is written anywhere, and an account that
helps with labels (the triage or the write role) accepts nothing.

- **To accept an issue**: read its raw text in the edit box, not the rendered page. Rewrite the four
  sections of its Agent brief in your own words and save, then apply `status:ready`. An agent acts on
  that text, so it is yours: labelling an issue its author wrote and you never edited is refused.
- **What the tools check** is who saved the text last. The rewriting is yours: an edit of the text by
  someone else after acceptance makes the brief refused.
- **If its text changes afterwards**, it must be accepted again: read it again, rewrite its brief,
  save, and remove and re-apply the label if someone else had applied it.
- **An issue you filed yourself** passes as it is.
- **Who reads the verdict**: the `Ready Issue` job on a pull request, once when it runs, and
  `bun run issues:brief <N>`, live, which prints the four sections and nothing else of the issue.
  Run the second before you review a pull request: an edit made since the job ran shows there.
- **An agent under the maintainer's account is the maintainer** to this check: the two names it
  compares are GitHub accounts. Hence the go of the rule's §6 before an agent edits such an issue
  or labels it.
- **Read the text you accept, in the edit box**: Markdown can fold or hide a part of it on the rendered
  page. Whether the change does what the brief asks is for the review of the diff.

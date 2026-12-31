# ADR 048: One gated taxonomy for GitHub issues

**Status**: Accepted. Amended by A1 to A4 below; A3 replaces D5's scrub and D8's table, A4 ends the second tracker.
**Date**: 2026-10-20
**Decision Makers**: Founder + Architecture Review
**Related**: [ADR-035 — Documentation co-located with code](./035-documentation-co-located-with-code.md) (public prose lives with the code) · [ADR-047 — E2E architecture](./047-e2e-architecture-in-process-binary-and-gated-ci.md) (the `specs/` tree whose directories are the domains)

---

## Context

`sovrium/sovrium` on GitHub is where users, contributors, users' own AI assistants and our
agents file issues. An issue must reach its owner, and be picked up by an agent, without first being
re-read and re-classified by a person. That asks for one vocabulary, forms that fill it in, one
filing procedure, and a private road for a vulnerability.

The tracker this record started from, on 2026-10-20: 16 labels from three sources (GitHub defaults,
Dependabot, ad hoc) and 366 issues, 60 of them unlabelled. `bug` and `enhancement` duplicated
GitHub's native Issue Types.

## Decision

### D1 — Type is a GitHub Issue Type, scope and kind are labels

Every issue carries **one Issue Type** (`Bug`, `Feature`, `Task`, defined at organization
level) and **exactly one label per required axis**:

| Axis              | Required            | Values                                                                                         |
| ----------------- | ------------------- | ---------------------------------------------------------------------------------------------- |
| Type (Issue Type) | always              | `Bug` · `Feature` · `Task`                                                                     |
| `domain:`         | always, exactly one | one per product directory of `specs/`, plus the declared extras `desktop`, `docs`, `toolchain` |
| `bug:`            | on Bugs, one        | `regression` · `crash-or-data-loss` · `wrong-behaviour` · `performance` · `ux-a11y` · `compat` |
| `feature:`        | on Features, one    | `config-option` · `engine-primitive` · `recipe`                                                |
| `status:`         | lifecycle           | `needs-triage` (automatic) · `needs-info` · `ready` · `blocked`                                |
| `source:`         | optional            | `release-deferred` · `ai-drafted` · `agent`                                                    |
| contributor       | optional            | `good first issue` · `help wanted`                                                             |
| bot               | kept                | `dependencies`                                                                                 |

The Type is native and searchable (`type:Bug`), so a label repeating it is redundant and
drifts; the deleted `bug`/`enhancement` labels were exactly that. Kind and scope are labels
because GitHub has no other per-issue enumeration that forms, the API and search all share.

`status:ready` means **accepted AND workable**: the issue's Agent brief (acceptance
criteria, affected `src/` paths, verification, out of scope, related issues) is complete, so
a person or an agent can start from the issue alone.

Deleted: `bug`, `enhancement`, `documentation`, `question` (to Discussions), `javascript`,
`duplicate`, `invalid`, `wontfix` (GitHub's native close reasons replace the last three),
and `community` (one "Community apps" tracking issue with sub-issues replaces it).

### D2 — `domain:` is derived from `specs/`, not invented

The scope axis is named `domain:` because its values ARE the top-level directories of the
specification suite: an issue's scope reads the way the tests are organised, and the router
can go from `domain:tables` to `specs/tables/` without a lookup table. Directories that are
not an issue scope are `excluded`, each with a written reason: all four are test harness (`ci`,
`containers`, `fixtures`, `helpers`); scopes with no spec directory (`desktop`, `docs`,
`toolchain`) are `extras`, each with a written reason. Adding a `specs/` directory therefore
forces a decision: a new domain, or an exclusion that says why not.

### D3 — `.github/labels.yml` is the one source, and a drift gate holds the rest to it

`labels.yml` declares the types, the axes with one colour per prefix, the standalone labels,
the extras and exclusions, and a `legacyMap` (old label → new type/labels) for the migration.
Everything else reads it or is checked against it by `Issue Taxonomy Drift`
(`scripts/drift/check-issue-taxonomy.ts`, skip flag `--skip-issue-taxonomy`):

1. `domain:` values equal the `specs/` directories minus exclusions plus extras;
2. every axis dropdown in every form lists exactly that axis's values, and every form label
   is declared;
3. every form sets a declared Issue Type and adds `status:needs-triage`;
4. every form ends with the same Agent brief and the same two checkboxes, same ids;
5. the triage workflow's value lists and the headings it reads equal `labels.yml` and the
   forms;
6. `scripts/dev/file-issue.ts` renders the same section headings as the forms and reads the
   taxonomy only through `scripts/lib/issue-taxonomy.ts`;
7. no internal reference in any of these files;
8. once the engine's shared report-URL builder exists (`src/**/issue-report-url.ts`), its
   exported `ISSUE_FORM_FIELD_IDS` names every form with exactly that form's field ids, and
   its exported `ISSUE_FORM_DROPDOWN_OPTIONS` lists every fixed-choice dropdown (every
   dropdown but the axis ones, which rule 2 holds) with exactly the form's options, in the
   form's order, byte for byte — a prefilled value that is not an option is dropped;
9. an archived label is not also an active label, a `legacyMap` entry, or archived twice.

### D4 — One form per kind, with stable field ids

`.github/ISSUE_TEMPLATE/` holds `bug.yml`, `feature-config-option.yml`,
`feature-engine-primitive.yml`, `feature-recipe.yml` and `task.yml`; `config.yml` disables
blank issues and links the advisory form and the manual. Each form sets its
`type:` (the issue-form key GitHub documents as "the issue type that will be automatically
added") and its kind label. Field ids are a public contract: the engine and `sovrium report`
prefill them by URL (`issues/new?template=bug.yml&version=…`), so renaming one breaks every
link already printed. The engine-primitive form asks why the capability cannot be composed
from existing pieces, the standing "challenge new primitives" rule written into the form.

### D5 — Agents file through one script; the public issue never names internals

`scripts/dev/file-issue.ts` validates against the form and `labels.yml`, refuses `security`,
scrubs title and body (internal references, agent names, business context), dedupes on title or
crash signature (an open match becomes a comment), and creates the issue with its Type and
labels in one API call. An agent-filed issue must arrive with acceptance criteria and
verification written. Internal routing (domain → owning agent → `specs/` directory) lives in
`.claude/rules/issues.md`, derived at pickup time, so the public issue stays
stranger-readable.

### D6 — The security fork

A vulnerability is **never** an issue. It is a private draft GitHub security advisory
(severity, CWE, affected versions) at `/security/advisories/new`, which `SECURITY.md` names
as the primary channel with email as the fallback, `config.yml` links from the issue
chooser, every form repeats, and `file-issue.ts` prints instead of filing. `domain:security`
is for public hardening features only.

### D7 — Triage is automated, and changes nothing it cannot read from the form

`.github/workflows/issue-triage.yml` turns form answers into `domain:` and `bug:` labels,
adds `source:ai-drafted` when that box is ticked, and keeps `status:needs-triage` with one
comment naming what is missing (Type, `domain:`, kind). A weekly sweep lists open issues
without a Type or a `domain:` label in the run summary and edits nothing. Comments are public
and name only labels and forms.

### A1 — Two trackers, one taxonomy (founder, 2026-10-20; ended by A4)

An issue a stranger could not act on went to a second tracker carrying the same taxonomy.

#### D8 — Every issue is classified before anything else

The filing procedure's first decision is where the matter goes: a vulnerability to a private draft
advisory, a host fault to whoever runs the host, everything else to a tracker. Two of its
tie-breakers still hold: the public issue is complete on its own, and in
doubt nothing is published (publishing later is possible, un-publishing is not).

#### D9 — The second tracker carried the same taxonomy

Same labels, same forms, same Agent brief. `relabel-issues.ts` gained then what it keeps today: it edits
titles and bodies, closes as not planned, completed or duplicate (REST `state_reason`,
`duplicate_issue_id`), adds declared extra labels and attaches sub-issues, so a cleanup never needs
a hand-run `gh` call.

### Amendment note (2026-10-21) — triage has an owning agent

Issue intake is handled by `issue-triager`. Its standing tracker writes are listed in the agent. The
decisions above are unchanged.

### A2 — Public roadmap board (founder, 2026-10-23)

A stranger can read every public issue but cannot see which of them are coming next, and
which shipped. A GitHub Projects (v2) board answers that from data the tracker already holds.

#### D10 — The board is built from public GitHub issues only

- **Scope.** One Project, "Sovrium Roadmap", owned by the `sovrium` organisation, linked to
  `sovrium/sovrium` and public. Its ONLY source is issues of GitHub `sovrium/sovrium`: no security
  advisory, no draft item. It cannot leak, because everything on it is already public.
- **README.** The board's README states that it shows public issues only.

#### D11 — One field, Target; status comes from the labels

- **Target**, a single-select field with exactly two values: `Next release` and `Later`.
  Never a milestone named after a version: the version is computed by CI at the cut, so a
  named one would be wrong as often as right, and `release-manager` keeps its ban on
  creating milestones.
- **No Status field.** Status is read from the `status:` labels already on every issue,
  through label-filtered views. The built-in workflows only add a new item to Todo and move
  a closed one to Done. A second status would drift from the label, for the same reason
  labels for type were rejected (Alternatives considered).
- **No "In progress" column.** Nothing would move a card when a local branch starts.
- **No Priority or Effort fields.** Nothing would keep them true.

#### D12 — Views, writes and owners

- **Views.** _Roadmap_: features, grouped by Target. _Bugs_: bugs, grouped by `domain:`.
  _Recently shipped_: closed issues.
- **Standing write (e)** for `issue-triager`: **add a typed public issue to the Roadmap
  Project and set its Target field.** No status moves and no closing. Every other board
  write stays a founder go per batch, like the rest of the triager's writes.
- **Owners.** `issue-triager` keeps the board current and writes the routing briefs; the
  main session dispatches the fixes to their owners; `release-manager` closes issues at
  publish through `Closes #N`, and the board moves them to Done by itself.

### A3 — One public tracker (founder, 2026-12-22)

The whole repository is public: its specs, documents, gates and agent instructions with the code.

#### D13 — Every engine issue is public unless it needs private context

- **The split.** GitHub `sovrium/sovrium` is the engine's one tracker. What cannot be understood or
  acted on without a customer's situation or the company's own business, after an honest attempt to
  write it for a stranger, is not an issue there. This replaces D8's
  table and its tie-breakers; the current ones are in `.claude/rules/issues.md` §1.
- **The scrub** of a public issue refuses what the `Public Content` gate refuses in the tree
  (`scripts/lib/drift/public-content-rules.ts`), an agent's name, and business context. A path or
  an id of this repository is welcome: a contributor asked to turn a spec green needs its file and
  its id. This replaces D5's list.

### A4 — The second tracker leaves the repository (2026-12-24)

#### D14 — One tracker

- **`issues:file` and `issues:sync-labels` accept `--tracker github`** and refuse any other name
  rather than ignore it. A `relabel` row asking for a move is an unknown action, and stops the run.
- **Rule 9 of the gate** checks the archived labels.

### A5 — Only the maintainer marks an issue ready (founder, 2026-12-28)

#### D15 — `status:ready` stays only when an account with `admin` applied it

- **The ruling.** The promise to a reporter is "report it, and we build the fix". The maintainer alone
  decides which outside issues are accepted, and some are declined.
- **The mechanism.** GitHub lets every account with the triage role apply any label. The triage
  workflow therefore runs on that label, asks for the permission of the account that applied it, and
  removes it without `admin`, with the reason. An answer it cannot read counts as a refusal.
- **Every issue, not only a stranger's.** `Ready Issue` already asks that the labeller be the last
  writer of the text, so a label from anyone but the maintainer never helps an issue he wrote.
- **Rejected**: a login or a team in the workflow (the first writes a person into the tree, the second
  needs a token that reads the organisation), and `author_association`, which GitHub gives for the
  author of an issue and which does not tell an administrator from another member.

## Consequences

- **The forms wait for the labels.** GitHub reads forms and workflows from the default branch, and
  silently drops a label a form names that does not exist yet: sync the labels first.
- **Migration is reversible except prune.** `sync-labels.ts --apply` renames a legacy label
  whose `legacyMap` entry has exactly one target (issues keep it), creates the rest, and
  deletes nothing; `--prune` runs only after the issue cleanup. `relabel-issues.ts` applies a
  reviewed CSV. Both are dry-run by default.
- **History is archived, not pruned.** Labels a retired process left on closed issues or pull
  requests can be declared under `archived:` in `labels.yml`. `sync-labels.ts` keeps them exactly as
  the tracker holds them — never created, edited or deleted, `--prune` included — and never lists
  them as undeclared, so `--prune` can run without erasing that history. An archived label may not
  also be active (`Issue Taxonomy Drift`, rule 9).
- **Dropdown prefill is not documented by GitHub.** The docs state that an `id` is "the
  canonical field identifier for URL query parameter prefills" and that URL parameters fill
  "custom text fields"; whether a dropdown accepts a prefilled option is unverified. The
  report-URL builder must not depend on it for anything the reporter cannot correct.
- **One more gate.** `Issue Taxonomy Drift` fails when `specs/` gains a directory with no
  decision about it, which is the point.

## Alternatives considered

- **Keep labels for type (`bug`, `enhancement`).** Rejected: duplicates the native Type, which
  GitHub search, projects and the API already expose, and the two drift.
- **Free-form `area:` labels.** Rejected by the founder: a scope vocabulary with no source
  rots; deriving it from `specs/` gives it one and makes routing mechanical.
- **Markdown issue templates.** Rejected: they cannot set a Type, cannot offer a dropdown,
  and cannot be prefilled by field id.

## Review

Review on **2027-04-20**, or when GitHub documents dropdown prefill or adds per-issue fields
that could replace an axis label.

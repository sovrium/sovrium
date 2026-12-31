# ADR-039: Config Stability on 0.x

**Status**: Accepted
**Date**: 2026-10-06
**Decision Makers**: Founder, `repo-toolchain-architect`
**Related**: [ADR-022](./022-admin-dashboard-operational-data-console.md), [ADR-035](./035-documentation-co-located-with-code.md)

---

## Context

The config file is Sovrium's public contract: an operator writes it once and upgrades the
binary under it. Sovrium is pre-1.0, and semantic versioning puts no constraint on a 0.x
release — any minor may break anything. In practice that freedom had been used twice in
October 2026 alone: the table component lost its view switcher and the keys that served it,
and the page `form` lost its create path to `forms[]`. Both removals shipped with a
migration message for every key (`removed-keys.ts` beside each component), and the upgrade
guide's 0.30 → 0.31 section lists them, so an operator who upgrades is refused with the
replacement named rather than with a bare `Unknown property`.

That was care, not policy. Nothing held the next removal to the same bar, nothing tested the
messages against real configs, and an operator got no notice before the release that refused
their config.

The founder's decision: **stay on 0.x** — no 1.0 commitment yet — but make the config surface
behave as if it had one for removals.

## Decision

### D1 — A user-facing key is removed only after one release of deprecation

On 0.x, a user-facing schema key (anything an operator writes in `app.yaml` / `app.ts`) is
removed in two steps, in two different releases:

1. **Deprecate.** The key keeps validating. Its entry goes in `DEPRECATED_KEYS`
   (`src/domain/models/app/app-deprecated-keys.ts`) with the replacement it names, the release
   that first warned (`deprecatedIn`) and the release that will refuse it (`removedIn`).
   `sovrium validate` and `sovrium start` print one warning per occurrence, naming the path,
   the replacement and the removal release. The config still validates and starts: a warning
   is never a refusal.
2. **Remove** — in a LATER release, at the earliest the next one. The entry leaves
   `DEPRECATED_KEYS`, the key leaves the schema, and its message moves to the `removed-keys.ts`
   beside the component, which the excess-property reporter shows on refusal. The upgrade
   guide's section for that release lists it in a `Removed | Replace with` table.

A renamed key is a removal of the old name: deprecate it, accept both for one release, then
remove the old one.

**Value deprecations in flight.** A value a key still accepts can be deprecated the same way: the
config keeps validating and starting, `sovrium validate`, `sovrium start` and `sovrium build` print
the warning through the same path as `DEPRECATED_KEYS` (`warnDeprecatedKeys`), naming the value and
the release that will refuse it, and the refusal comes in a later release.

| Deprecated value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Warned from               | Refused from | Ruled by                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | ------------ | ----------------------------------------------------------------------------------------- |
| An index's `where` that is not a formula over its table's fields (a call outside the formula vocabulary, a name that is not a field, `SELECT`, `TABLE` or `VALUES` outside quoted text). **No longer in flight**: 0.48.0 removed `tables[].indexes` and refuses a unique rule's `where` that is not a formula over its table's fields (upgrade guide, `Configs 0.48 refuses`)                                                                                                                                                                                                                      | never warned in a release | 0.48.0       | DEC-1544 Amendment A2 point 8, A3 point 6                                                 |
| A component's `mode: single` `dataSource` bound to a table view (`view`) whose `param` names a table field the view's `fields` leave out, so no address can name a record through it (warned by `collectViewParamWarnings` in `src/domain/models/app/pages/data-source-view-validation.ts`; a page's own `dataSource` doing the same is refused at load since 0.47.1, so it is not a deprecation) **No longer in flight**: announced for 0.50, missed the 0.50.0 cut (the warning shipped, the refusal did not), refused from 0.51.0 (upgrade guide, `Configs 0.51 refuses, and the fix for each`) | 0.48.0                    | 0.51.0       | DEC-1691 Amendment 1 point 3; moved from 0.49.0 by DEC-1749; moved to 0.51.0 by DEC-1814  |
| An `email/suppress` step reached through `automation/call` (directly or through further calls, in either `mode`, at any nesting) from an automation whose own triggers the email-list gate refuses: a form submission, a webhook without `auth`, or a `session` webhook without an admin-equivalent `requiredRole`. **No longer in flight**: the warning never shipped, 0.48.0 refuses it at validation (`validateEmailSuppressTriggers` in `src/domain/models/app/automations/trigger/email-suppress-trigger-validation.ts`; upgrade guide, `Configs 0.48 refuses`)                               | never warned in a release | 0.48.0       | DEC-1704 Amendment A1 point 2                                                             |
| A table, link table or view stored, on PostgreSQL, under the name of one of the engine's indexes or under a name starting with `sqlite_` (a start on SQLite already refuses it) **No longer in flight**: announced for 0.50, missed the 0.50.0 cut (the warning shipped, the refusal did not), refused from 0.51.0 (upgrade guide, `Configs 0.51 refuses, and the fix for each`)                                                                                                                                                                                                                   | 0.48.0                    | 0.51.0       | DEC-1647; moved from 0.49.0 by DEC-1749; moved to 0.51.0 by DEC-1814                      |
| A unique rule whose `name` another rule of the table or one of the engine's indexes already holds **No longer in flight**: announced for 0.50, missed the 0.50.0 cut (the warning shipped, the refusal did not), refused from 0.51.0 (upgrade guide, `Configs 0.51 refuses, and the fix for each`)                                                                                                                                                                                                                                                                                                 | 0.48.0                    | 0.51.0       | DEC-1702; moved from 0.49.0 by DEC-1749; moved to 0.51.0 by DEC-1814                      |
| A button's, row action's or record button's `visibleWhen` or `disabledWhen` testing a write-only field's own value **No longer in flight**: announced for 0.50, missed the 0.50.0 cut (the warning shipped, the refusal did not), refused from 0.51.0 (upgrade guide, `Configs 0.51 refuses, and the fix for each`)                                                                                                                                                                                                                                                                                | 0.48.0                    | 0.51.0       | DEC-1430; moved from 0.49.0 by DEC-1749; moved to 0.51.0 by DEC-1814                      |
| Action templates that reach each other through `$ref` (a cycle of templates) **No longer in flight**: announced for 0.50, missed the 0.50.0 cut (the warning shipped, the refusal did not), refused from 0.51.0 (upgrade guide, `Configs 0.51 refuses, and the fix for each`)                                                                                                                                                                                                                                                                                                                      | 0.48.0                    | 0.51.0       | DEC-1687 point 5; moved from 0.49.0 by DEC-1749; moved to 0.51.0 by DEC-1814              |
| A filled value such as `$param.<name>` placed in author HTML where it is written empty, such as inside a `<script>` **No longer in flight**: announced for 0.50, missed the 0.50.0 cut (the warning shipped, the refusal did not), refused from 0.51.0 (upgrade guide, `Configs 0.51 refuses, and the fix for each`)                                                                                                                                                                                                                                                                               | 0.48.0                    | 0.51.0       | DEC-1660 point 23; moved from 0.49.0 by DEC-1749; moved to 0.51.0 by DEC-1814             |
| A short-link destination written as a path a browser sends elsewhere (`/\example.com`). **No longer in flight**: the 0.48 guide said it warns until the next release; missed the 0.50.0 cut, refused from 0.51.0                                                                                                                                                                                                                                                                                                                                                                                   | 0.48.0                    | 0.51.0       | DEC-1749 (the "next release" wording); DEC-1814 point 1 (G)                               |
| A view, count, rollup or lookup filter value that only looks like a relative date (`$today+1m`). **No longer in flight**: missed the 0.50.0 cut, refused from 0.51.0                                                                                                                                                                                                                                                                                                                                                                                                                               | 0.48.0                    | 0.51.0       | DEC-1643, DEC-1645; DEC-1814 point 1 (H)                                                  |
| An interface-text override under the old key `forms.notYetOpen` (`sovrium.forms.notYetOpen`; the key is `sovrium.form.notYetOpen`). **No longer in flight**: the manual said the old name is read until 0.50.0; missed the 0.50.0 cut, no longer read from 0.51.0                                                                                                                                                                                                                                                                                                                                  | 0.48.0                    | 0.51.0       | DEC-1469 point 9; DEC-1814 point 1 (I)                                                    |
| An `auth.defaultRole` that administers the app (`admin`, or a role as high). Committed after the v0.50.0 tag under an "Upgrading to 0.50.1" heading that said "refused from 0.51"; no published release printed it and there is no 0.50.1. **No longer in flight**: refused from 0.53.0 (upgrade guide, `Upgrading from 0.52 to 0.53: refused shapes`)                                                                                                                                                                                                                                             | 0.51.0                    | 0.53.0       | DEC-1758; DEC-1814 point 4; moved from 0.52.0 by DEC-2051; DEC-2092, DEC-2229             |
| An `AUTH_SECRET` shorter than 32 characters or published in examples (an environment value, warned through the same path). Same history as the row above. **In flight**                                                                                                                                                                                                                                                                                                                                                                                                                            | 0.51.0                    | 0.54.0       | DEC-1758; DEC-1814 point 4; moved from 0.52.0 by DEC-2051, then from 0.53.0 by DEC-2207   |
| `maxEventsPerDay` on an `event-calendar`. **No longer in flight**: a removed key from 0.53.0 (upgrade guide, `Upgrading from 0.52 to 0.53: a removed key`)                                                                                                                                                                                                                                                                                                                                                                                                                                         | 0.51.0                    | 0.53.0       | DEC-1765 point 5; moved from 0.52.0 by DEC-2051; DEC-2092, DEC-2229                       |
| A field named `created_at`, `updated_at` or `deleted_at` whose type is not the engine type of that name (`collectEngineDateNameWarnings` in `src/domain/models/app/tables/engine-date-name-validation.ts`). **In flight**                                                                                                                                                                                                                                                                                                                                                                          | 0.51.0                    | 0.54.0       | DEC-1800 point 1; moved from 0.52.0 by DEC-2051, then from 0.53.0 by DEC-2207             |
| A form question, an appointment's start or end, or a table's `dateDependencies` that writes one of the record's own dates. **No longer in flight**: refused from 0.53.0 (upgrade guide, `Upgrading from 0.52 to 0.53: refused shapes`)                                                                                                                                                                                                                                                                                                                                                             | 0.51.0                    | 0.53.0       | DEC-1800 point 7; moved from 0.52.0 by DEC-2051; DEC-2092, DEC-2229                       |
| A `$design.colors.<name>` the design does not declare. **No longer in flight**: refused from 0.53.0 (upgrade guide, `Upgrading from 0.52 to 0.53: refused shapes`)                                                                                                                                                                                                                                                                                                                                                                                                                                 | 0.51.0                    | 0.53.0       | DEC-1816 Amendment 1; moved from 0.52.0 by DEC-2051; DEC-2092, DEC-2229                   |
| A data component a card would place: brought in by a template, written inside a container of the card, in a gallery's `hoverOverlay` or in a carousel's card. **No longer in flight**: refused from 0.53.0 (upgrade guide, `Upgrading from 0.52 to 0.53: refused shapes`)                                                                                                                                                                                                                                                                                                                          | 0.51.0                    | 0.53.0       | DEC-1816 Amendment 1; DEC-1821 point 6; moved from 0.52.0 by DEC-2051; DEC-2092, DEC-2229 |
| An empty `confirm` on a bulk action. **No longer in flight**: refused from 0.53.0 (upgrade guide, `Upgrading from 0.52 to 0.53: refused shapes`)                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 0.51.0                    | 0.53.0       | DEC-1841 Amendment 1 point 6; moved from 0.52.0 by DEC-2051; DEC-2092, DEC-2229           |
| An entry of `env` that declares a variable with `fromStore` under the name of one of the server's settings: any `SOVRIUM_*` name, a credential the server keeps for itself, or a setting listed in `src/domain/models/app/env-store-setting-name-validation.ts` (warned by `collectStoreSettingNameWarnings` there). The server reads its settings from its own environment, so the entry sets nothing for it, and `$env.NAME` answers the store's value. Replace with another name for the variable, and the setting in the server's own environment. **In flight**                               | 0.53.0                    | 0.54.0       | DEC-2253 points 4 and 5                                                                   |

### D1a — Amendment 2026-12-13: the refusals announced for 0.50 land in 0.51.0, and the version a promise names is held by a gate

Nine refusals were announced for 0.50 and shipped in 0.50.0 as warnings only: the warning text,
the schema annotations, the manual fragments and the 0.49 section of the upgrade guide all said
0.50 refuses them, and the binary did not. Nothing compared the version a warning names with the
release being cut; D4 step 2 asked the release process to check it, by hand, and it was missed.
The founder approved them as breaking changes of 0.51.0 (DEC-1814): (A) a unique rule whose
`name` another rule or an engine index already holds; (B) a table, link table or view stored
under a name the engine keeps; (C) a component's `mode: single` binding whose `param` field its
view leaves out; (D) a button's, row action's or record button's `visibleWhen` or `disabledWhen`
testing a write-only field's own value; (E) action templates reaching each other through `$ref`;
(F) a filled `$param.*` value placed in author HTML where it is written empty; (G) a short-link
destination such as `/\example.com`; (H) a filter value that only looks like a relative date;
(I) an override under the old interface-text key `forms.notYetOpen`. Each has had three
published releases of warning (0.48, 0.49, 0.50), two more than D1 asks; a refusal that misses
the 0.51.0 cut slips to 0.52.0 alone, its warning, fragment and guide saying so. The refusal is
the warning's sentence minus the schedule: where, what, and what to write instead, no version.

The `auth.defaultRole` and weak `AUTH_SECRET` warnings were committed after the v0.50.0 tag, under
an "Upgrading to 0.50.1" heading that promised a refusal in 0.51. No published release has
printed them and there is no 0.50.1, so D1's one release of warning has not happened: they first
warn in 0.51.0 and are refused from 0.52.0 (moved to 0.53.0 by DEC-2051, D1b, then to 0.54.0 by
DEC-2207, D1c; `auth.defaultRole` is refused from 0.53.0 after all, D1d). The table under D1 records all
eleven.

**The rule the gate now enforces.** No release carries a promise of a refusal for itself or an
earlier release. `Refusal Version Drift` (`scripts/drift/check-refusal-version.ts`, inside the
Global Drift Check, `--skip-refusal-version`, ENFORCING) reads every announcement under `src/`:
a constant or property named like `REFUSED_FROM`, `REMOVED_IN`, `removedIn` or `until` holding a
version, and every warning string and manual line reading "refused from X", "from X it is
refused", "until X" or, since 2026-12-24, "X refuses it" (comments are not read; "refused since X" is
the past tense). It fails when
X is at or below the release being cut, which it computes as the cut does (`analyze()` of
`scripts/release/analyze-commits.ts` over the commits since the newest release tag), because
`package.json` names the previous release until the cut bumps it. An upgrade-guide section of an
older release is history and is not judged; the live carriers of a promise always are. A warning
introduced during a release's development therefore names the release after it, and a pending
refusal fails the gate from the first commit that makes the next release a minor, while it can
still land or move. Its contract is in `docs/architecture/quality-gates.md`.

### D1b — Amendment 2026-12-24: the seven refusals announced for 0.52.0 move to 0.53.0

D1c moves the seven again, to 0.54.0; this section stays as the record of the first move.

0.51.0 warned about seven configs, each naming 0.52.0 as the release that refuses it: the two of D1a
(`auth.defaultRole`, a weak `AUTH_SECRET`) and five announced on the way to that release (the last five
rows of the table under D1). The next release adds a capability, so it is 0.52.0.

All seven are refused from 0.53.0, together, and 0.52.0 warns once more (DEC-2051). D1 sets the earliest
release a refusal may land in, not the latest, so moving one later breaks nobody. What D1a asks still
holds: a promise names a release, never "a later one", and the move is written in the warning, the
option's description, the manual and the upgrade guide at once.

`Refusal Version Drift` holds the date: it fails from the first commit that makes the next release the
one a pending refusal names.

### D1c — Amendment 2026-12-28: the same seven refusals move to 0.54.0

D1d brings six of them back to 0.53.0; this section stays as the record of the second move, and holds
for the two others.

All seven are refused from 0.54.0, together, and 0.53.0 warns once more (DEC-2207). As in D1b, a later
refusal breaks nobody, because D1 sets the earliest release and not the latest, and the move is written
in the warning, the option's description, the manual and the upgrade guide at once. Another move is the
founder's to decide.

### D1d — Amendment 2026-12-29: six of the refusals land in 0.53.0, two stay at 0.54.0

Six refusals land in 0.53.0, the release 0.52.0 announced, so they keep the promise that release printed
and D1c's move is undone for them (DEC-2229). D1c counted seven rows; splitting the engine date's row in
two makes eight.

- **Refused from 0.53.0**: the removed key `maxEventsPerDay` on an `event-calendar`, and five
  values: a default role that administers the app, an undeclared design colour, a data component a
  card would place, an empty `confirm` on a bulk action, and config that writes one of a record's
  own dates. 0.51.0 and 0.52.0 warned about each, more than the one release D1 asks.
- **Refused from 0.54.0, still a warning in 0.53.0**: a weak or published `AUTH_SECRET`, and a
  field named after one of a record's own dates with another type. Both reach what is already
  stored (what the old secret encrypted, the dates the column holds), so an edit of the config
  does not answer them, and each needs work of its own first. Another move is the founder's.

`maxEventsPerDay` followed D1's two steps for a key: its entry left `DEPRECATED_KEYS`, which is
empty again, for `src/domain/models/app/pages/components/component-types/data/calendar/removed-keys.ts`,
and `Config Compatibility` probes its row of the upgrade guide. The five values have no such row: the
table under D1 records them, with the two that wait.

### D2 — The two 2026-10 removals are the recorded exception

The table view switcher (3.3b) and the page form's create path (3.3c) were removed in the
0.30 → 0.31 window, before this policy took effect, without a deprecation release. They are
the exception, not a precedent. Each still refuses with its replacement named, and the
compatibility corpus (D3) holds that refusal to that bar for as long as the frozen 0.30
configs exist.

### D2b — Amendment 2026-10-07: two automation operators removed without a deprecation window

Founder-signed 2026-10-07, as part of the document-generation work
([ADR-040](./040-document-rendering-engines.md)). A third recorded exception to D1 of the same
kind as D2: removed in one release, **no deprecation window and no alias**.

| Removed                              | Replace with                             | Why no deprecation release                                                                                                                                                                                                      |
| ------------------------------------ | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type: file, operator: generatePdf`  | `type: document, operator: generatePdf`  | The action never honoured its contract: a text-only, one-page writer that ignored `pageSize`, `orientation`, `margins` and `data`. A deprecation release would keep warning about a capability that never worked as documented. |
| `type: file, operator: generateXlsx` | `type: document, operator: generateXlsx` | Moved, not retired: generation joins the `document/*` family. The from-data behaviour stays; template-fill mode is added later. Keeping the old name for a release would be an alias, which the founder ruled out.              |

**Who is affected**: no frozen corpus config
(`scripts/baselines/config-corpus/0.30`, `0.31`), no template under `src/templates/` and no entry of
`src/library/` uses either operator (`git grep -E "generatePdf|generateXlsx"`).

**The refusal names the replacement — and a removed operator is a VALUE, not a key.**
`DEPRECATED_KEYS` (`app-deprecated-keys.ts`) holds still-valid keys and cannot refuse anything,
and the `removed-keys.ts` tables are keyed by property name. The mechanism that refuses a removed
discriminator value is therefore new: a table keyed by the `type/operator` pair (on the pattern of
`retired-types.ts` for component types), read by a raw pre-decode scan over every action list —
`automations[*].actions[*]`, nested `loop` / `path` bodies, `app.actions[]` — on the
`collectDeprecationWarnings` raw-walk pattern. Without it, an unknown `file/generatePdf` is blamed
on the `ref` arm of the action union and the operator is told nothing useful. It is built in the
implementation phase (Phase 2) and probed by `Config Compatibility` like any removed-key row.

**D4.3 applies to both rows**: the upgrade guide's section for the release that removes them lists
each in a `Removed | Replace with` table, which the gate then probes.

**Not a precedent.** D2b does not widen D2 in general. It records two named operators on two stated
grounds — a contract the code never met, and a family move with nothing in the corpus to break. The
next removal of a user-facing key or value takes D1's deprecation release unless the founder signs
another named exception here.

### D2c — Amendment 2026-10-08: three delay lengths refused without a deprecation window

Signed by the founder on 2026-10-08, as part of making long delays durable (a
run waiting longer than a minute is now parked in the database and resumed by a sweep, instead of
sleeping in the process). The founder chose this exception over a deprecation window. A fourth
recorded exception to D1, of D2b's kind: refused in one release, **no deprecation window and no
alias** — and, like D2b, what goes is a VALUE, not a key.

| Removed                                          | Replace with                                             | Why no deprecation release                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------ | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `delay/wait` with a `duration` over 90 days      | Use a `cron` trigger that reads the records that are due | The value never worked: the engine silently clamped every wait to 60 seconds, so a `duration: 120d` step resumed after one minute. A warning release would keep promising a delay the engine has never kept. An `until` resolving past 90 days fails the step at runtime instead, since its distance is only known then. |
| `delay/webhook` with a `timeout` over 90 days    | Use a `cron` trigger that reads the records that are due | Same clamp: the timeout fired after 60 seconds whatever it declared. A parked run resumes against the configuration of the day it resumes, so a horizon past 90 days belongs to a schedule.                                                                                                                              |
| `delay/queue` with an `interval` over one minute | Use a `cron` trigger that reads the records that are due | Same clamp. The queue spaces actions inside the running process and is never parked, so a spacing measured in minutes is a schedule, not a queue.                                                                                                                                                                        |

**Who is affected, measured 2026-10-08**: no frozen corpus
config (`scripts/baselines/config-corpus/0.30`, `0.31`, `0.32`), no template under `src/templates/` and
no entry of `src/library/` declares any of the three. The longest delay any of them holds is a
`timeout: 14d`; none declares a `delay/queue` at all.

**The refusal names the replacement.** `validateDelayLimits`
(`src/domain/models/app/automations/actions/delay/delay-limits-validation.ts`) runs over the raw
config at the shared decode boundary, so boot, `sovrium validate` and a watch reload refuse alike.
It reads every delay step of an automation however deeply a `path` or a `loop` nests it, and words
each refusal as:

```text
Automation '<name>', step '<step>': `<prop>` <value> is longer than <limit>, the most a delay/<operator> step allows. Use a `cron` trigger that reads the records that are due instead.
```

The backticked `cron` is what `Config Compatibility` matches against the right cell of each row,
and `instead` is the migration marker that makes the refusal a named one.

**D4.3 applies to all three rows**: the upgrade guide's `## Upgrading from 0.32 to 0.33` section
lists each in a `Removed | Replace with` table, its left cell exactly as in the table above, and
`Config Compatibility` probes each — the value one step past the limit (`91d`, `61s`) must be
refused citing `cron`, beside a control at the limit (`90d`, `60s`) that must be valid.

**Not a precedent.** D2c does not widen D2 either. It records three named values on one ground: a
behaviour the engine never delivered, with nothing in the corpus, the templates or the library
that relied on it.

### D2d — Amendment 2026-10-08: two step names reserved without a deprecation window

Founder-signed 2026-10-08, as part of giving nested loops their own scopes
([DEC-401](../../user-stories/decisions.md)): `{{loop.*}}` now reads the innermost loop and
`{{loops.<loop name>.*}}` any loop around a step. Both roots share the namespace of step outputs,
so a step named `loop` or `loops` would shadow them. A fifth recorded exception to D1: refused in
one release, **no deprecation window and no alias**. What goes is neither a key nor a value of an
enumeration but two values of a free-text field, the step `name`.

| Refused                        | Replace with                                                                      | Why no deprecation release                                                                                                                                                         |
| ------------------------------ | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A step named `loop` or `loops` | Any other step name, and every `{{loop.…}}` or `{{loops.…}}` that read its output | A warning release would keep the step valid while its output silently shadows, or is shadowed by, the loop roots: a step named `loops` would hide `{{loops.*}}` for the whole run. |

**Scope: exactly these two names**, at any depth — a top-level step of
`automations[*].actions`, a step nested in a `loop` or a `path` however deep, and a step inside an
`app.actions[]` template. No other step name is reserved by this amendment.

**Who is affected, measured 2026-10-08**: no frozen corpus
config (`scripts/baselines/config-corpus/0.30`, `0.31`, `0.32`, `0.33` — 84 configs), no template
under `src/templates/` and no entry of `src/library/` names a step `loop` or `loops`. `Config
Compatibility` runs the frozen corpus through the new check and stays green.

**The refusal names the fix.** `findReservedStepNames` and `findReservedNestedStepNames`
(`src/domain/models/app/automations/reserved-step-name-validation.ts`) run inside the automation
and action-template schemas, so boot, `sovrium validate` and a watch reload refuse alike, naming
the step and its path and ending `Rename the step, and every {{<name>.…}} that read its output.`

**D4.3 applies in prose, not as a probed table.** Nothing is removed — two names become
unavailable — so there is no `Removed | Replace with` row for `Config Compatibility` to probe. The
upgrade guide's `## Upgrading from 0.33 to 0.34` section lists the refusal under "Configs that are
refused" and names the fix ("Rename the step"). The refusal itself is held by the unit tests beside
the check and by `specs/automations/automation-definitions.spec.ts` and
`specs/automations/actions/loop.spec.ts`.

**Not a precedent.** D2d does not widen D2. It records two named step names on one ground: a name
that would silently shadow a template root, with nothing in the corpus, the templates or the
library that used it.

### D2e — Pointer 2026-10-11: the shadcn rename exception is recorded as [ADR-045 D11](./045-shadcn-as-the-design-system.md#d11-the-renames-of-this-programme--the-adr-039-d1-exception-signed-at-signature)

A sixth recorded exception to D1, of D2b's kind, signed with ADR-045: seven component type literals, five keys (four on `select`, one on `card`), four enumeration values and the `design.components` utility spellings take shadcn's names in one release, with no deprecation window and no alias; its table, measured affected set and refusal mechanisms live in ADR-045 D11 so the programme's record stays in one file. ADR-045's rev3 (2026-10-12) widened the same table with rows for `design.components` keys, `design.zones[].accentBudget` and the Plex `typeScale.family`, and states that the utility spellings are not refused at decode; D11 is the authority for the full list, and its "Not a precedent" clause stands.

### D2f — Amendment 2026-10-15: the composed-controls keys removed without a deprecation window

**Status: founder-signed 2026-10-15.** The composed-controls move ([DEC-610](../../user-stories/decisions.md)):
a data component no longer draws its own controls; the page composes them, and they reach the data
through the shared-filter channel. The move first shipped those keys as deprecated (warned in 0.39,
refused from 0.40, through `DEPRECATED_KEYS` in `app-deprecated-keys.ts`). The founder chose instead
to remove them in 0.39 itself. A seventh recorded exception to D1, of D2b's kind: removed in one
release, **no deprecation window and no alias**. 0.39.0 stays a minor: the removal commit carries no
`!`.

| Removed                                                                                                                                                | Replace with                                                                                                                                                                                | Why no deprecation release                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `toolbar` on a `table` (with its `search`, `filters`, `sort`, `facets`, `export` and `refresh`)                                                        | The library block `block/data-table-toolbar` above the grid, with `dataSource.bindTo` and `sharedFilter: {}` on the grid; the refresh button becomes `dataSource.refreshMode`               | The replacement ships in the same release: the publishers of DEC-610, the `between` range leaf and the block. A warning release would keep two toolbars valid for one release — the grid's own and the composed one — and every template, library entry and console page would carry both. |
| `search` on a `table`, `kanban`, `gallery`, `carousel`, `list`, `event-calendar`, `timeline`, `chart`, `kpi`, `form`, `container`, `graph` or `matrix` | A `search-input` with `publishes: { bindTo, param: q }` on the page, or the library block `block/data-table-toolbar`; the component listens with `dataSource.bindTo` and `sharedFilter: {}` | Same ground: the search box a page composes ships in this release, and a warning release would keep two search boxes valid on the same component.                                                                                                                                          |
| `dataSource.targetId`                                                                                                                                  | The `publishes` of the control that narrows the component, `{ bindTo, field, operator }`, with `dataSource.bindTo` and `sharedFilter: {}` on the component                                  | Never had a runtime reader: nothing resolved the id. A warning release would announce the end of a key that never did anything.                                                                                                                                                            |
| `action: { type: filter, targetDataSource }` on a page component                                                                                       | The `publishes` of the control that narrows the component, `{ bindTo, field, operator }`, with `dataSource.bindTo` and `sharedFilter: {}` on the component                                  | Never acted on: no client handler dispatches a `filter` action, and its `targetDataSource` named a `dataSource.targetId` nothing resolved.                                                                                                                                                 |

**Scope.** The thirteen `search` carriers are exactly the components that spread `dataBoundFields`
(`src/domain/models/app/pages/components/component-types/modules/data-bound.ts`, whose `search` is
`ComponentSearchSchema` from `component-search.ts`) plus `carousel`, which takes the gallery's. Two
other keys spelled `search` are NOT removed: the `tree`'s boolean filter box and the `command` menu's
own `search`. The fourth row is the PAGE action only; the automation step `type: filter, operator:
continue` is unrelated and stays.

**Proof that rows 3 and 4 never had a runtime reader**, measured 2026-10-15:

```bash
rg -n "targetDataSource|targetId" src -g '!*.test.ts'
```

Outside generated payloads and prose, every hit is the key's own schema declaration
(`data-source.ts`, `action-client.ts`, the example in `action.ts`), the `DEPRECATED_KEYS` entries, or
an unrelated local variable of the same name in `src/presentation/render/forms/form-runtime-multi-step.ts`
(the id of a multi-step form's next step).

**Who is affected, measured 2026-10-15.** Each grep over-matches — a rich-text
field's `toolbar`, a `parts.toolbar` class slot, a toolbar's own `search: true` — so the files were
read, not the counts:

- **Frozen corpus** — `git grep -nP '^\s*(toolbar|search):' -- scripts/baselines/config-corpus`: the
  `blog`, `company-os`, `crm` and `intranet` snapshots of every frozen release from 0.30, plus
  `app-starter` and `content-calendar` from 0.32. The real carriers are table toolbars (`app-starter`,
  `company-os`, `crm` twice, `intranet` twice) and three component-level `search` blocks
  (`company-os`, `crm` twice); the `blog` hit is a rich-text field's `toolbar` and the
  `content-calendar` hit a `parts.toolbar` class slot. A frozen snapshot is never edited (D3): from
  0.39 these configs are refused, and `Config Compatibility` holds that every refusal names its
  replacement. `git grep -nP 'targetId|targetDataSource' -- scripts/baselines/config-corpus` returns
  nothing; the corpus's `type: filter` hits are all automation steps.
- **Templates** — `git grep -nE "toolbar:|search:" -- templates`: `app-starter/library/block/data-table.yaml`,
  `company-os` and `crm` `config/pages/companies.yaml`, `crm/config/pages/contacts.yaml`, and
  `intranet`'s `people.yaml` and `publish.yaml`. The `blog/config/tables/posts.yaml` (rich-text field)
  and `content-calendar/config/pages/calendar.yaml` (`parts.toolbar`) hits are other keys.
- **Library** — `git grep -nE "toolbar:|search:" -- src/library`: `block/data-table.ts`;
  `block/sidebar-11.ts`'s `search: false` is the sidebar's own key.
- **The console's own pages** — `git grep -nE "toolbar:|search:" -- src/admin/config/pages`:
  `decisions.ts`; `data/automations.ts`, `buckets.ts`, `connections.ts`, `forms.ts`, `links.ts`,
  `tables.ts` and `users.ts`; and the design-system specimens `design-system/types/table.ts` and
  `design-system/ui-kit.ts`. The `rich-text-editor.ts` and `tree.ts` hits are those components' own
  keys.
- No template, library entry or console page uses `targetId` or `targetDataSource`.

Every live carrier above is migrated in the same change-set as the removal (the schema, the refusals
and the fixtures in one lane; the block, the templates, the library and the console pages in its
sibling), so `Config Compatibility`'s live corpus stays valid at the merge.

**The refusal names the replacement.** The keys go to `removed-keys.ts` tables — `toolbar` and
`search` on `table` beside the component, `search` on the twelve other carriers in a shared module
table, `targetId` beside the data source — wired through `removed-key-hints.ts`; the `filter` action
is a discriminator VALUE and goes to `retired-values.ts`. `DEPRECATED_KEYS` is empty again once they
leave it. The `toolbar` refusal replaces the nested one the 0.30 → 0.31 `toolbar.*` rows relied on —
once `toolbar` itself is unknown, its children are never reached — so its message must also cite
those rows' replacements (`kanban`, `views[]` or `dataSource.view`, `columns`, `rowHeight`), or their
probes fail.

**D4.3 applies to all four rows**: the upgrade guide's `## Upgrading from 0.38 to 0.39` section lists
each in a `Removed | Replace with` table, its left cell exactly as in the table above, and `Config
Compatibility` probes each — one probe per toolbar sub-key and per `search` carrier, beside a control
without the key that must be valid.

**Not a precedent.** D2f does not widen D2. It records four named keys on two stated grounds — a
replacement that ships in the same release, so a warning release would only keep two ways to say one
thing valid for a release, and two keys no runtime ever read. The next removal of a user-facing key
or value takes D1's deprecation release unless the founder signs another named exception here.

### D2g — Amendment 2026-10-16: `design.codeBlock` made inert in its deprecation release

**Status: founder-signed 2026-10-16** ([DEC-646](../../user-stories/decisions.md)). An eighth
recorded exception to D1, of a different kind from D2b–D2f. Those removed a key or value with no
deprecation release. This one keeps the deprecation release but empties it. D1 step 1 says a
deprecated key "keeps validating", and the implication is that it keeps working for that release.
`design.codeBlock` keeps validating, but from 0.40 it does nothing.

| Deprecated and ignored from 0.40, refused from 0.41 | Replace with                                                                                                                             | Why not honoured for its deprecation release                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `design.codeBlock` (`theme`, `darkTheme`)           | Nothing: remove the key. Code blocks draw shadcn/ui's default pair, `github-light` in the light scheme and `github-dark` in the dark one | shadcn is the design system ([ADR-045](./045-shadcn-as-the-design-system.md)), and its Code Block has no theme option. So a per-app code theme was a customisation shadcn does not have, outside the contract of `design`, `design.components`, `classes` and `className`. Honouring it for one more release would keep its two defects for that release: a near-black slab on every light page of an app naming `github-dark`, and ai-chat answers drawing light-theme ink on the dark chrome a named dark theme emitted. Ignoring it loses nothing: the default pair is what every app that names nothing already draws. |

**What 0.40 does.** The schema still accepts `design.codeBlock`, and its entry in `DEPRECATED_KEYS`
(`src/domain/models/app/app-deprecated-keys.ts`, `deprecatedIn: '0.40'`, `removedIn: '0.41'`)
makes `sovrium validate`, `start` and `build` print the deprecation warning. Its replacement text
says the key is ignored. A `code` component, a markdown fence and an ai-chat answer then render
exactly as they would with no key. **What 0.41 does:** D1 step 2, unchanged. The entry leaves
`DEPRECATED_KEYS`, the key leaves `DesignSchema`, its message moves to the `removed-keys.ts` table
beside the design schema, and D4.3 puts it in the 0.41 section's `Removed | Replace with` table.

**Who is affected, measured 2026-10-16.** The grep also matches the
`classes.codeBlock` class slot, which is a different key, so the files were read rather than counted:

- **Frozen corpus.** `git grep -l codeBlock -- scripts/baselines/config-corpus` finds `api-only`,
  `automation-recipes`, `blog`, `docs-site`, `hello-world` and `mcp-server` in each of the ten
  frozen releases from 0.30 to 0.39. Each names `design.codeBlock`, and the second hit in `blog` and
  `docs-site` is a `classes.codeBlock` slot. Frozen snapshots are never edited (D3). They stay valid
  in 0.40 with a warning, and from 0.41 `Config Compatibility` holds their refusal to name its
  replacement.
- **Templates.** The same six declare it, under `config/design.yaml`, or `app.yaml` and `app.ts` for
  `hello-world`. Removing it from them is `product-surface-pilot`'s (DEC-646 item 4). Until then they
  render the default pair and warn.
- No entry of `src/library/` and no page of the console declares it.

**The upgrade note** is in `src/docs/guides/upgrade-rollback.md`, under `## Upgrading from 0.39 to
0.40`. It says the key is ignored and refused from 0.41. It also says what an app that named
`github-dark` loses: code blocks that stay dark on every page.

**Not a precedent.** D2g does not widen D1. It records one named key on one stated ground: honouring
the key would keep two defects alive for a release, and the inert default is what every app that
names nothing already draws. A future deprecated key keeps working for its deprecation release, as
D1 says, unless the founder signs another named exception here.

### D2h — Amendment 2026-10-17: an attachment field naming an undeclared bucket refused without a deprecation window

**Status: founder-signed 2026-10-17** ([DEC-654](../../user-stories/decisions.md), Amendment A point 5). A ninth recorded exception to D1. Like D2b–D2f, it refuses
a value with no deprecation release.

| Refused from 0.40                                                          | Replace with                                                                          | Why no deprecation release                                                                                                                               |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An attachment field whose `bucket` names a bucket the app does not declare | Declare the bucket under `buckets`, or drop the field's `bucket` to store in `system` | A bucket's declaration is what gives its files their rules. A name with no declaration has none to follow, so there is no meaning to keep for a release. |

**What 0.40 does.** `validateFieldBucketReferences`
(`src/domain/models/app/buckets/field-bucket-reference-validation.ts`) runs inside `AppSchema`, so
the refusal applies at `sovrium validate`, at `start` and on hot reload. A field's `bucket` must
name a declared bucket, the built-in `system`, or `avatars`; those two stay accepted. The rule holds
whether or not the app declares a `buckets` block. A field that names no bucket stores into `system`
and is not judged.

**The upgrade consequence.** An already-deployed app with an orphaned field `bucket`, for example
one whose bucket declaration was removed later, refuses to boot after the upgrade. The refusal names
the table, the field and the bucket, and lists the declared buckets. The fix is one of two edits:
declare the bucket, or drop the field's `bucket`.

**The upgrade note** is in `src/docs/guides/upgrade-rollback.md`, under `## Upgrading from 0.39 to
0.40`.

**Not a precedent.** D2h does not widen D2. It records one refusal on one stated ground: a field's
`bucket` names a bucket the app declares. The next refusal of a user-facing key or value takes D1's
deprecation release unless the founder signs another named exception here.

### D2i — Amendment 2026-10-18: a design colour that is not exactly one colour refused without a deprecation window

**Status: ACCEPTED, founder-signed 2026-10-18.** A tenth recorded exception to D1. Like D2b–D2f and
D2h, it refuses a value with no deprecation release, of D2h's kind. Its scope is every key built on
`ColorValueSchema` (see **Which keys** below), not `design.colors` alone.

**Founder signature:** signed on 2026-10-18, for an immediate refusal, as a named exception to D1
modelled on D2h. Genuine single colours stay accepted.

| Refused from 0.40                                                                                                                                             | Replace with                                                                                                                                               | Why no deprecation release                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A colour-typed design value that holds more than one colour: anything after the closing parenthesis, two values, or a nested function such as `rgb(var(--x))` | The colour alone. To follow another token, a ramp reference in `design.colorRoles[role].value` rather than `var()` ([ADR-032](./032-color-value-oklch.md)) | The key holds one colour, and the colour part of such a value stays accepted, unchanged, once the rest is removed. No config measured below holds one, so a warning release would protect nobody. |

**What stays accepted.** A genuine single colour is unchanged: a 6- or 8-digit hex literal, or one
complete `rgb(`, `rgba(`, `hsl(`, `hsla(` or `oklch(` call whose arguments are numbers, units,
keywords such as `none` and the separators `,` `/` `%`. `var(` and `color-mix(` are refused, as is a
3-digit hex.

**Which keys.** One schema, `ColorValueSchema` (`src/domain/models/app/design/colors.ts`), carries
the rule, so it reaches every key that decodes through it: `design.colors`, `design.darkColors`,
every step of `design.ramps` (through `RampValueSchema`), and `design.colorRoles[role].value` and
`.dark` (through `RampValueSchema` again). A ramp reference stays a reference and is not judged as a
colour.

**What 0.40 does.** The check runs inside `AppSchema`, so the refusal applies at `sovrium validate`,
at `start` and on hot reload. As landed, the value must match `^#(?:[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$` or
`^(?:rgba?|hsla?|oklch)\([0-9A-Za-z.,%/+ -]*\)$`, and a refusal reads:

```text
Color value must be exactly ONE colour: a hex literal (#RRGGBB or #RRGGBBAA), or one complete rgb(a), hsl(a) or oklch() call with nothing after its closing parenthesis. Its arguments are numbers, units and separators only — no `url(…)`, no nested function, no `;`. `var(…)` and `color-mix(…)` are references, not values: nothing reading this config can resolve one, so a token that follows another is written as a reference the schema understands (`design.colorRoles[role].value`) rather than as CSS. See ADR-032.
```

The decode error places it under the offending path. The landed text is the authority: if the
message changes, this quote is updated in the same change-set.

**Who is affected, measured 2026-10-18.** Every config file was
decoded, and each string under the keys above was tested against both patterns, the 0.39 one and
the proposed one:

- **Frozen corpus.** 216 files across the ten frozen releases 0.30 to 0.39, holding 8,190 colour
  values. **None** is accepted by the 0.39 pattern and refused by the proposed one, so
  `Config Compatibility` gains no refusal to hold. Frozen snapshots are never edited (D3), and none
  needs to be.
- **Templates, the library and the console.** No YAML or JSON config under `src/templates/` holds such
  a value. A text search of `src/templates/`, `src/library/`, `src/admin/` and the README for a colour
  call followed by more text inside one string literal finds none.

**The upgrade consequence.** An already-deployed app with such a value refuses to boot after the
upgrade. Only a hand-written config can hold one. The refusal names the path, and the fix is one
edit: delete everything after the colour.

**The upgrade note is required** in `src/docs/guides/upgrade-rollback.md`, under
`## Upgrading from 0.39 to 0.40`, beside D2h's. It is `product-specs-architect`'s to write, in the
same change-set as the schema. It names the keys, gives one refused example and its fix, and says
the check runs at startup, so an operator runs `sovrium validate` with 0.40 before restarting. If
it is written as a `Removed | Replace with` row, D3 requires a probe for it like any other row.

**Alternatives considered.**

- **Warn for one release, refuse in 0.41** (D1 as written). Rejected: with nothing in the corpus to
  protect, a warning release delays the rule for nobody's benefit.
- **Accept the value in 0.40 but emit only its colour part**, making the tail inert in the
  deprecation release as D2g did for `design.codeBlock`. Rejected: that is itself an exception to
  D1, of D2g's kind (a deprecated value that keeps validating and does nothing), so it would need
  its own signed section here anyway. It also needs a second parser to decide where the colour ends,
  beside the schema that already decides it. With nothing in the corpus to protect, refusing is the
  smaller exception.

**Not a precedent.** D2i does not widen D2. It records one refusal on one stated ground: a colour
key holds exactly one colour, and that colour is still accepted once the rest is removed. The next
refusal of a user-facing key or value takes D1's deprecation release unless the founder signs
another named exception here.

### D2j — Amendment 2026-10-28: the single-select `conditions` key refused without a deprecation window

**Status: ACCEPTED, founder-signed 2026-11-01 (ruling given verbally 2026-10-28).** An eleventh
recorded exception to D1, of D2f's kind: the key is refused in the release that ships its
replacement, 0.46, with **no deprecation window and no alias**. The founder gave the ruling on
2026-10-28, in the business-rules-on-record-writes programme, and signed it on 2026-11-01, after
0.46.0 had been published with the refusal.

| Removed                                                                                                                    | Replace with                                                                                                                                        | Why no deprecation release                                                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `conditions` on a `single-select` field (`tables[].fields[].conditions`, `[{ when: <option>, then: { readOnly: true } }]`) | A table-level lock rule: `rules: [{ name, kind: lock, when: { field: <field>, operator: eq, value: <option> } }]` on the table that holds the field | The replacement ships in the same release. A lock is a rule of the table, held for every record write. A warning release would keep two ways to declare one for a release, and every change to one would have to be made to the other. |

**What 0.46 does.** The key leaves the single-select field schema, so a config carrying it is
refused at `sovrium validate`, at `start` and on hot reload. The refusal names the replacement: the
key's message goes to a new `removed-keys.ts` table beside the selection field types
(`src/domain/models/app/tables/fields/field-types/selection/removed-keys.ts`, modelled on
`src/domain/models/app/forms/removed-keys.ts`), wired through `removed-key-hints.ts` like the
others, with the migration hint "`conditions` has been removed: declare `rules: [{ kind: lock, when:
{ field: <f>, operator: eq, value: <X> } }]` on the table". No runtime reader of the key remains.

**Who is affected, measured 2026-10-28.** The key's name is a common word
(automation steps and filters carry `conditions:` too), so the hits were read, not counted:

- **Frozen corpus.** `git grep -nE 'then:\s*\{\s*readOnly' -- scripts/baselines/config-corpus`
  returns nothing, and no `readOnly: true` in the corpus sits under a `when:`/`then:` pair: every
  hit is a page component's own `readOnly`. No frozen config, in `0.39` or in any other frozen
  release from 0.30 to 0.45, uses the key, so `Config Compatibility` gains no refusal over a frozen
  file. Frozen snapshots are never edited (D3), and none needs to be.
- **Templates, the library and the console.** The same grep over `src/templates/`, `src/library/`
  and `src/admin/` returns nothing; no template under `src/templates/` uses the key.
- **Specs.** Two files use it: `specs/tables/table-advanced.spec.ts` (two fixtures) and
  `specs/pages/crud-components/update-record-form.spec.ts` (one). Both are rewritten to a `rules`
  lock in the same change-set as the removal, by `product-specs-architect`.

**D4.3 applies.** The upgrade guide gains a `## Upgrading from 0.45 to 0.46` section in
`src/docs/guides/upgrade-rollback.md`, whose `Removed | Replace with` table lists `conditions` with
its left cell as in the table above. `Config Compatibility` derives its probe from that row: a config
carrying the key must be refused naming `rules`, beside the same field without the key, which must
be valid. The row and the fragment are `product-specs-architect`'s, in the same change-set as the
schema.

**Commit type.** The schema-and-refusal commit is `feat(tables)!:`, its body a `BREAKING CHANGE:`
naming `conditions` → `rules`. On 0.x a breaking change bumps the MINOR, not the major
(`bumpVersion` in `scripts/release/analyze-commits.ts`), so 0.46.0 stays a minor; the precedent is
the `feat(forms)!:` of 0.44.0 (`disabledWhen` refused on a hosted form field). Unlike D2f, the commit
carries the `!`: the key's removal is the point of the release line, not a side effect of it.

**Not a precedent.** D2j does not widen D2. It records one named key on one stated ground: its
replacement ships in the same release, so a warning release would only keep a second way to declare
a lock valid beside it. The next removal of a user-facing key or value takes D1's deprecation
release unless the founder signs another named exception here.

### D2k — Amendment 2026-10-31: a `visibility.record` gate on a `contentDir` page refused without a deprecation window

**Status: ACCEPTED 2026-11-01, by the founder's delegated choice.** After the ruling of 2026-10-31,
the founder delegated this one decision to `product-specs-architect`, which reviewed it against
published 0.46.0 and kept the refusal rather than move it to a warning in a 0.46.x patch. A twelfth
recorded exception to D1, of D2b's kind: a value refused in one release, 0.46, with **no deprecation
window and no alias**. Its ground: a value with no meaning where it is written.

| Refused from 0.46                                                   | Replace with                                                                                                 | Why no deprecation release                                                                                                                                                 |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `visibility.record` on a component of a page routed by `contentDir` | Nothing replaces it: remove the gate, or use `visibility.when`, `visibility.roles` or `visibility.condition` | An article hands a component no record, so the gate has nothing to read and can never pass. A warning release would keep accepting a gate that means nothing on that page. |

**What 0.46 does.** The page binding rules refuse a `visibility.record` gate with no ancestor
binding a record (`src/domain/models/app/pages/record-visibility-validation.ts`). A `contentDir`
page binds none, so a gate written on such a page, at any depth, with no ancestor holding a
`dataSource`, fails config load: at `sovrium validate`, at `start` and on a watch reload. A gate
inside a row template on that page stays valid, because a row template has rows to read. The
refusal, as `sovrium validate` prints it from 0.46.0:

```text
page "<name>" declares visibility.record on a "<type>" component with no record-binding ancestor — an article of a page routed by contentDir hands a component no record, so the gate could never pass. Remove the gate, or use `visibility.when`, `visibility.roles` or `visibility.condition` instead. A gate inside a row template on this page stays valid
```

**At render, separately from the refusal.** Validation does not expand a named template, and the
same template can be valid on one page and not on another, so a gated template root cannot be
refused at load. On a `contentDir` page it is omitted at render. The config keeps validating, so
this is not an exception to D1, and the guide's 0.46 section says so in prose.

**Who is affected, measured 2026-10-31 and again 2026-11-01**, the
second with 0.46 frozen. Every YAML and JSON file under `src/templates/` and
`scripts/baselines/config-corpus/` was parsed, 1,012 files in the second run, and each node declaring
`contentDir` was walked for a `visibility.record` gate at any depth:

- **Frozen corpus.** Each frozen release from 0.30 to 0.46 holds `contentDir` pages, and none holds a
  record gate; the only gate on one is a `visibility.roles` on the knowledge base's navigation. So
  `Config Compatibility` gains no refusal over a frozen file. Frozen snapshots are never edited (D3),
  and none needs to be.
- **Templates, the library and the console.** No template's `contentDir` page declares one, in the
  page files or the partials they `$ref`. No file under `src/library/` or `src/admin/` names
  `contentDir`. The repository has no `examples/` directory.
- **Specs.** Two spec files hold both `contentDir` and a record gate.
  `specs/cli/design-system-pages-export-robustness.spec.ts` has its gate on a different page, one bound
  to a single record. `specs/pages/access/page-record-visibility.spec.ts` is the spec that pins this
  refusal, added with it.
- **sovrium.com.** Its config, read on 2026-10-26 at 0.44.0, holds no record gate in its
  `contentDir` page files. An outside operator's config cannot be measured at all.

**The upgrade consequence.** An already-deployed app with such a gate refuses to boot after the
upgrade. Only a hand-written config can hold one. The fix is one edit: remove the gate, or use one of
the other `visibility` keys, which do not need a record. The guide tells an operator to run
`sovrium validate` with the new version before stopping the old server, so a refusal costs an edit, not
downtime.

**D4.3 applies.** The `## Upgrading from 0.45 to 0.46` section of
`src/docs/guides/upgrade-rollback.md` lists the gate in its `Removed | Replace with` table, its left
cell as in the table above, and `Config Compatibility` derives its probe from that row: a config
carrying the gate must be refused citing the row's replacement, beside the same page without the gate,
which must be valid.

**Alternatives considered.**

- **Warn for one release, refuse in 0.47** (D1 as written), including as a late 0.46.x patch after
  0.46.0 had shipped the refusal. Rejected: nothing in the corpus, the templates or the library
  relies on the value, so the release of notice protects no known config. A refusal at load says
  what is wrong where the author can correct it, and a patch would give 0.46 two contracts within
  one minor.
- **Omit the gated component at render, with no refusal.** Rejected: a gate that can never pass is
  an authoring mistake, and the author should learn so at `sovrium validate`, not when a section is
  missing from a page. Render-time omission stays only where validation cannot see the gate.

**Not a precedent.** D2k does not widen D2. It records one refusal on one stated ground: a gate with
no record to read, with nothing in the corpus, the templates or the library that relied on it. Its
delegation covers D2k alone and delegates no other exception. The next refusal of a user-facing key or
value takes D1's deprecation release unless the founder signs another named exception here.

### D2l — Amendment 2026-11-09: a `$currentUser` value the engine cannot resolve refused by `sovrium validate` without a deprecation window

**Status: founder-signed 2026-11-09** ([DEC-1317](../../user-stories/decisions.md), point 13). The
founder accepted the product owner's recommendation to sign this exception. A thirteenth recorded
exception to D1, of D2h's kind: a value refused with no deprecation release.

| Refused from 0.48                                                                                                                                                                                                                          | Replace with                                                                                                                                                                                                                            | Why no deprecation release                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A value naming `$currentUser` that is not a known spelling (an unknown property, a space around it, another letter case, a misspelled path, a list entry), in a row rule, a view filter, a page data-source filter or a form choice filter | One of `$currentUser.id`, `$currentUser.email`, `$currentUser.role`, `$currentUser.isUnrestricted` or `$currentUser.assignments.<table>`, spelled exactly; in a business rule, nothing (a business rule never names the person writing) | A value written to name the reader and spelled another way names nobody, so the rule cannot say what its author meant. The refusal gives the spelling to write. |

**What 0.48 does.** `sovrium validate` exits 1, naming the table and rule (or the view, page or
form), the field, the value and the spelling to write instead. Unlike D2h and D2k, the refusal is
**validate-only** for rules and filters: `sovrium start`, `sovrium build` and a watch reload print
the same text as a warning, and the value admits no row, so an instance upgraded in place keeps
serving. A business rule naming `$currentUser` in any spelling or list entry is refused at validate
and at load, so such a business rule stops `sovrium start`, unlike the rules and filters above
([DEC-1317](../../user-stories/decisions.md), point 14). `sovrium dev`, an authoring command,
refuses what `sovrium validate` refuses, and so do the config tools' validate and write calls. Two
changes ship beside the refusal and are not exceptions to D1, because no config that validated stops
validating: a list in a page data-source filter, a form choice filter or a pin source that holds an
entry the engine cannot resolve matches no row, and a known reference inside such a list is resolved
for the reader entry by entry, as in a row rule and a view.

**Who is affected, measured 2026-11-09.** Every file under the frozen corpus
(`scripts/baselines/config-corpus/0.30` to `0.47`) and `src/templates/` was searched for
`$currentUser` in any letter case. Of the 284 occurrences, 277 are `$currentUser.id` written as a
scalar value, six are template field defaults `default: $currentUser`, which are not concerned, and
one is the supabase template's own prose naming that default. They hold no unknown spelling, no
space around a reference and no list entry, so `Config Compatibility` gains no refusal over a frozen
file, and no frozen or template filter changes meaning under the list resolution. No frozen config
holds a business rule naming `$currentUser`, and the frozen corpus passes `Config Compatibility` at
0.48. An outside operator's config cannot be measured.

**The upgrade consequence.** A config holding such a value in a rule or filter fails `sovrium
validate` after the upgrade, while an instance upgraded in place keeps serving with that value
admitting no row. The fix is one edit: spell the reference right. A config holding a business rule
that names `$currentUser` in any spelling or list entry stops `sovrium start` after the upgrade; the
fix is to remove the reference, because a business rule describes the data, whoever writes it. The
guide tells an operator to run `sovrium validate` with the new version before stopping the old
server, so either refusal costs an edit, not downtime.

**D4.3 applies.** The `## Upgrading from 0.47 to 0.48` section of
`src/docs/guides/upgrade-rollback.md` lists the value in its `Removed | Replace with` table, its left
cell as in the table above, and `Config Compatibility` probes it: a row rule comparing a field with
`$currentUser.name` under `neq` must be refused citing the row's replacement, beside the same rule
with `$currentUser.email`, which must be valid. The business-rule case is a prose bullet under that
section's `### Configs that are refused` heading, not a table row: `Config Compatibility` reads only
`Removed` tables, so it probes no bullet, and the refusal at `validate` and at `start` is pinned by the
E2E criterion `APP-TABLES-RULES-052` instead.

**Not a precedent.** D2l does not widen D2. It records one refusal on one ground: a value written to
name the reader that the engine cannot resolve. The next refusal takes D1's deprecation release unless
the founder signs another named exception here.

### D2m — Amendment 2026-11-13: five formula refusals that stop `sovrium start` without a deprecation window (interim, countersigned 2026-11-30)

**Status: interim, ruled by the product owner; countersigned by the founder, 2026-11-30, at the 0.48.0 cut.** The product
owner ruled these refusals on the founder's delegation ([DEC-1536](../../user-stories/decisions.md),
Amendments A3 point 3, A4 points 1 and 5, A5), each as an exception to D1 of D2h's kind: a value
refused with no deprecation release. The signature is the founder's, at the release cut that first
carries one of them.

**Founder countersignature:** countersigned by the founder, 2026-11-30, at the 0.48.0 cut.

Each refusal is enforced by `sovrium validate` and stops `sovrium start` before any table is migrated,
with a sentence naming the table, the formula field and what it holds. "Landed in" names the release
that first carried the refusal.

| Refused from the release that carries it                                                                                                                        | Replace with                                                                                        | State            |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ---------------- |
| A formula holding `SELECT` outside single-quoted text, or naming in double quotes something that is not a field of its own table                                | Text between single quotes; another table read through a lookup, rollup or count field              | Landed in 0.48.0 |
| A formula over a write-only or encrypted field, however the field is spelled, directly or through another formula                                               | Remove the field from the formula                                                                   | Landed in 0.48.0 |
| A formula calling, under the name of one of its table's fields, a function the formula language does not list                                                   | A function of the formula language; the field itself is still read when written without parentheses | Landed in 0.48.0 |
| Two formulas reading each other through double-quoted names                                                                                                     | Break the circle: one formula of the pair stops reading the other                                   | Landed in 0.48.0 |
| A formula holding, outside text between single quotes, a character the formula language does not use (a non-breaking space or an accented letter, for instance) | Move the character into text between single quotes, or replace it with a plain space                | Landed in 0.48.0 |

**Why no deprecation release.** A formula computes from the fields of its own table, with the
functions of the formula language, within the table's permissions. These five are outside that
definition, so a deprecation release would announce the end of something the language does not offer.
The formula is refused with a sentence rather than withheld silently: only an operator writes one, and
can rewrite it.

**What an operator sees.** The release notes list each refusal under breaking changes.
`sovrium validate` exits 1, and `sovrium start` refuses the same config with the same sentence
(DEC-1542 places that refusal before any table is migrated).

**Who is affected: not measured here.** `Config Compatibility` runs over the frozen corpus
(`scripts/baselines/config-corpus/`) and `src/templates/`. An outside operator's config cannot be
measured.

**D4.3 applies.** The upgrade section of `src/docs/guides/upgrade-rollback.md` for the release that
carries these refusals lists each in its `Removed | Replace with` table or its refused-configs
bullets, written by `product-specs-architect`, the guide's owner, in the same change-set as the
refusal it describes.

**Not a precedent.** D2m does not widen D2. It records five refusals on one ground: a formula
outside the formula language or its table's permissions. Two other forms (a translatable field read
through double quotes; an own field written between backticks or square brackets) were ruled the other
way, deprecated first under D1, and are not part of this exception. When a refusal lands on `main`,
its row's state changes to "Landed in" with the release that carries it, in the same change-set.

### D2n — Amendment 2026-11-13: a class holding a character no class name uses, or loading another resource, refused without a deprecation window (interim, countersigned 2026-11-30)

**Status: interim, ruled by the product owner; countersigned by the founder, 2026-11-30, at the
0.48.0 cut.** The product owner ruled this refusal on the founder's delegation
([DEC-1543](../../user-stories/decisions.md), Amendments A1 point 1 and A2), as an exception to D1
of D2h's kind: a value refused with no deprecation release. The signature is the founder's, at the
release cut that first carries it.

**Founder countersignature:** countersigned by the founder, 2026-11-30, at the 0.48.0 cut.

One rule holds every class list of a config: a component's `className` and `class` at any depth of its
`props`, `classes`, `design.components`, a static table's column classes, a cell style rule's
`className`, a list entry's metadata classes, and a form's classes. `sovrium validate` refuses it,
`sovrium start` refuses it before any table is migrated, and a `--watch` save or a `sovrium reload` is
refused when read, the previous configuration still serving. The refusal names the class and the
character or function it holds.

| Refused from the release that carries it                                                                                                                                                                                  | Replace with                                                                                                                                             | State            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| A class holding a backslash, a semicolon, a brace or a control character; a double quote anywhere but around an attribute selector's value; or an arbitrary value calling a function that loads or draws another resource | The class without the character; any other quoted value in single quotes (`content-['open']`); an image through `design.imagery` or an `image` component | Landed in 0.48.0 |

**Why no deprecation release.** A class list holds class names. No class name needs one of these
characters, and an image has its own keys, so there is no supported use to retire over a release.

**Who is affected, measured on the branch.** Every class key of the frozen corpus
(`scripts/baselines/config-corpus/0.30` to `0.47`), `src/templates/`, the template overlays and
`src/admin/` was searched for the refused characters (DEC-1543 A2, point 3). None holds a backslash, a
semicolon or a brace; the only double quotes are attribute selector values, which stay legal, so
`Config Compatibility` gains no refusal over a frozen file. An outside operator's config cannot be
measured.

**D4.3 applies.** The `## Upgrading from 0.47 to 0.48` section of `src/docs/guides/upgrade-rollback.md`
states the refusal in its refused-configs bullets, written by `product-specs-architect`, the guide's
owner.

**Not a precedent.** D2n does not widen D2. It records one refusal on one ground: a class list carrying
something that is not a class name. The next refusal takes D1's deprecation release unless the founder
signs another named exception here. When the refusal lands on `main`, its row's state changes to
"Landed in" with the release that carries it, in the same change-set.

### D2o — Amendment 2026-11-13: a view written as a query takes no permissions, no feed and no page binding, refused without a deprecation window (interim, countersigned 2026-11-30)

**Status: interim, ruled by the product owner; countersigned by the founder, 2026-11-30, at the
0.48.0 cut.** The product owner ruled this refusal on the founder's delegation
([DEC-1545](../../user-stories/decisions.md), points 2, 3 and 7), as an exception to D1 of D2h's
kind: a value refused with no deprecation release. The signature is the founder's, at the release
cut that first carries it.

**Founder countersignature:** countersigned by the founder, 2026-11-30, at the 0.48.0 cut.

A view written as a SQL `query` (with or without `materialized`) is never served as records: no road
serves it, and the database still holds it for the operator's own SQL clients. `sovrium validate`, a
start and a reload refuse a config that gives such a view a way to be read, with a sentence naming the
view, its table and what to write instead.

| Refused from the release that carries it                                                                                                                                                                                                                                                                                                                                                        | Replace with                                                                                                                                                               | State            |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `permissions` (a role list, `'all'`, `'authenticated'` or `{ public: true }`) or `feed` on a view written as a query; or such a view named to be read as records by a page component's `dataSource.view`, a page button's `openEmailExport.view`, `openAiSummary.view` or `openAiDrafts.view`, a graph or matrix source's `dataSource.nodes[].view`, or a relationship field's `selection.view` | Nothing on the query view; a view described by `fields`, `filters` and `sorts`, or the table itself; a `kpi` or `chart` bound to the table for a figure members should see | Landed in 0.48.0 |

The five keys after `dataSource.view` are the ones [DEC-1545](../../user-stories/decisions.md)
Amendment A1 point 1 lists: each is a records road (an emailed export, the records handed to an agent,
a graph's nodes, a link picker's choices), so each takes the page binding's refusal with its own path.
An automation's record trigger reads no records through the view and is not refused.

**A follow-up refusal is planned, not landed:** `isDefault: true` on a view written as a query
(DEC-1545 A1 point 6). No consumer is served such a view, so the flag declares nothing. When it
lands it is a refusal of this exception's kind and takes its own row in the table above, with its
release.

**Why no deprecation release.** The engine cannot tell which rows and fields a query's output
derives from, so no row rule or field grant can be applied to it: a grant on such a view is one the
engine cannot honour, and there is nothing to keep for a release.

**Who is affected, measured 2026-11-13 (DEC-1545 point 7).** The frozen config corpus, every
template and overlay, the operator console and `examples/` declare no view written as a query. An
outside operator's config cannot be measured.

**D4.3 applies.** The upgrade section of `src/docs/guides/upgrade-rollback.md` for the release that
carries the refusal lists it, written by `product-specs-architect`, the guide's owner, in the same
change-set as the refusal.

**Not a precedent.** D2o does not widen D2. It records one refusal on one ground: a grant or a
publication on a view whose output no row rule or field grant can be applied to. The next refusal
takes D1's deprecation release unless the founder signs another named exception here. When the
refusal lands on `main`, its row's state changes to "Landed in" with the release
that carries it, in the same change-set.

### D2p — Amendment 2026-11-13, widened 2026-11-15: configuration SQL runs as one statement and is read as its database reads it, and a check is written in the formula language, refused without a deprecation window (interim, countersigned 2026-11-30)

**Status: interim, ruled by the product owner; countersigned by the founder, 2026-11-30, at the
0.48.0 cut.** The product owner ruled these refusals on the founder's delegation
([DEC-1544](../../user-stories/decisions.md), Amendment A1 point 4, Amendment A2 points 1, 2, 5 and
8, Amendment A3 points 4 and 8), each as an exception to D1 of D2h's kind: a value refused with no
deprecation release. The signature is the founder's, at the release cut that first carries one of
them. The 2026-11-15 widening covers the reading of A2 point 2 and the check rule of A2 point 8,
which the 2026-11-13 text left out.

**Founder countersignature:** countersigned by the founder, 2026-11-30, at the 0.48.0 cut.

Configuration SQL is a view's `query`, a table's `constraints[].check`, an index's `where` and a
domain's `check` in `postgres.types`. Two rules hold every piece of it.

- **One statement, decided by the database.** Every execution of a DDL text carrying configuration
  SQL goes through one executor. On PostgreSQL it sends the text with exactly one bound value, which
  the text never references, so the driver uses the extended protocol and the server parses the
  whole text before running anything: a text holding a second statement, or referencing a parameter,
  is refused by the server. On SQLite it prepares the text, refuses it when the prepared statement
  is not the start of the text or when what follows holds another statement, and runs only the
  statement it prepared, never the text. Either way, one statement runs.
- **Read first, per engine, fail-closed, at load and on every start.** The same reading runs where
  the config is decoded, so `sovrium validate`, a start, a reload and a `--watch` save refuse for
  the same reasons with the same sentence, and it runs on every start, an unchanged config included.
  It follows the engine `DATABASE_URL` names, and PostgreSQL's rules for an app declaring a
  `postgres` block. On both engines it refuses a NUL, a carriage return that no line feed follows,
  U+000B, U+000C, U+0085, U+2028 and U+2029 outside quoted text, a piece ending inside a string, a
  quoted name or a comment, a condition holding a semicolon outside quoted text or ending inside a
  `--` comment, and a view's query holding a second statement. On PostgreSQL it also refuses,
  outside quoted text, a character outside ASCII, a dollar sign that does not open a dollar-quoted
  string, a string continued on the next line, a backslash directly before a plain string's closing
  quote, and a comment opened inside another. On SQLite it also refuses a parameter (`?`, or `:`,
  `@` or `$` followed by a name). A carriage return followed by a line feed is one line end and is
  accepted; a view's query may end with semicolons and comments, which are left out of the view.

Each refusal is a sentence naming the view, the constraint, the index or the domain, the position
and what to write instead.

| Refused from the release that carries it                                                                                                                                                                                                                                                                                                                                                                            | Replace with                                                                                                                                                                                                       | State            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- |
| A view's `query`, a table's `constraints[].check`, an index's `where` or a domain's `check` holding more than one statement (a second statement after a semicolon)                                                                                                                                                                                                                                                  | The first statement alone; a view's query may still end with semicolons and a comment                                                                                                                              | Landed in 0.48.0 |
| The same pieces holding a construct the reading does not take: on both engines a carriage return no line feed follows, a NUL, or U+000B, U+000C, U+0085, U+2028 or U+2029 outside quoted text; on PostgreSQL a character outside ASCII outside quoted text, a dollar sign that opens no dollar-quoted string, a string continued on the next line, a backslash before a string's closing quote, or a nested comment | Line feeds (or CR LF) for line ends; a name holding the character between double quotes; a space before `$$` or `$tag$`; the string on one line; `E'…'` with the backslash doubled; the first comment closed first | Landed in 0.48.0 |
| A `constraints[].check` that is not a formula over its table's fields: calling a function outside the formula vocabulary, naming something that is not a field of the table, or holding `SELECT`, `TABLE` or `VALUES` outside text between single quotes                                                                                                                                                            | The check written with the formula's operators and functions over the table's fields                                                                                                                               | Landed in 0.48.0 |
| At `sovrium validate`: a SQLite view query, check or index condition holding a parameter. No config that starts holds one: SQLite does not create a view, a check or an index with a parameter                                                                                                                                                                                                                      | The value itself                                                                                                                                                                                                   | Landed in 0.48.0 |

The domain's `check` is not a released key: it ships with the `postgres` block, and the formula
language's load rules refuse it at `sovrium validate` first (DEC-1544 Amendment A1 point 5). It is
listed because the start refuses it with the same rules. A view written as a query takes no refusal
beyond these: its query runs with the rights of the database role the app connects with, and no road
of the app serves its rows (DEC-1544 Amendment A3 point 2, D2o).

**Why no deprecation release.** Each key describes one thing: a view's query, a condition. A second
statement is described by no key, and a check is a condition over its table's fields, written in the
formula language, so there is no supported meaning to keep for a release. An index's `where` is
limited by PostgreSQL to immutable functions, so its formula rule is not part of this exception: it
follows D1 (see "Value deprecations in flight" under D1).

**Who is affected, measured 2026-11-13 (DEC-1544 Amendment A1 point 4, re-run for A2 point 8).** The
frozen config corpus (`scripts/baselines/config-corpus/0.30` to `0.47`), every template and overlay,
and `examples/` declare no `constraints`, no index `where` and no view `query`, and no file holds a
carriage return, so `Config Compatibility` gains no refusal over a frozen file. An outside operator's
config cannot be measured.

**What an operator changes on upgrade.** Run `sovrium validate` with the new version before stopping
the old server: each refused piece is named with its position and what to write instead. Remove what
follows a view query's first statement; end lines with a line feed (or CR LF); on PostgreSQL write a
name holding a non-ASCII character between double quotes and a string on one line; rewrite a check
with the formula's operators and functions over its table's fields; on SQLite write a value where a
parameter stood. A config with an index `where` outside the formula language still starts in 0.48,
with a warning naming the index.

**What the release does.** The release notes list the refusals under breaking changes, but for the
parameter refusal at `validate`, since no config that starts holds one.

**D4.3 applies.** The `## Upgrading from 0.47 to 0.48` section of `src/docs/guides/upgrade-rollback.md`
states the refusals in its refused-configs bullets, written by `product-specs-architect`, the guide's
owner, in the same change-set as the refusal.

**Not a precedent.** D2p does not widen D2. It records refusals on one ground: a piece of
configuration SQL holds what its key describes and nothing else. The next refusal takes D1's
deprecation release unless the founder signs another named exception here. When a refusal lands on
`main`, its row's state changes to "Landed in" with the release that carries it, in the same
change-set.

### D2q — Amendment 2026-11-17, narrowed 2026-11-18: a literal automation pattern the linear matcher cannot read refused when the config loads, without a deprecation window (interim, countersigned 2026-11-30)

**Status: interim, ruled by the product owner; countersigned by the founder, 2026-11-30, at the
0.48.0 cut.** The product owner ruled this refusal on the founder's delegation
([DEC-1595](../../user-stories/decisions.md), point 4, Amendments A1 to A4), as an exception to D1
of D2h's kind: a value refused with no deprecation release (DEC-1595 point 4 names D2h and D2i as
its precedents). The signature is the founder's, at the release cut that first carries it.

**Founder countersignature:** countersigned by the founder, 2026-11-30, at the 0.48.0 cut.

Every automation pattern runs on the engine's linear matcher, within a fixed number of steps per
test and over at most 32,768 characters of text: the `matches` condition operator, a browser step's
`extract.pattern`, and the `regex` and `matchAll` template helpers. A pattern written as a literal
in the config for a `matches` condition (a record trigger's condition, a `path/branch` path, a
`filter/continue` or a `flow/goto`) or for a browser step's `extract.pattern` is read when the
config loads. `sovrium validate` and `sovrium start` refuse it when the matcher cannot read it, with
a sentence naming the automation, the step and the construct, followed by one way to write the same
test within what the matcher reads (DEC-1595 Amendment A4 point 4); a `--watch` save or a `sovrium
reload` is refused the same way, the previous configuration still serving.

| Refused from the release that carries it                                                                                                                                                                                                                                                                                                                                                                                           | Replace with                                                                                                                                                                                          | State            |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| A literal `matches` value or `extract.pattern` holding a back-reference (`\1`, `\k<name>`), look-around (`(?=`, `(?!`, `(?<=`, `(?<!`), a Unicode property (`\p{…}`), inline flags (`(?i:…)`), a control escape (`\cJ`), an escaped letter that names nothing (`\q`), a class range with a class at one end (`[\d-z]`), a counted repeat over 2,049, more than 256 characters, or more repetition than the matcher's program holds | The same test written with literals, classes, `\d \w \s`, `.`, anchors, groups, alternation and quantifiers: match the text needed rather than looking around it; each refusal names one such rewrite | Landed in 0.48.0 |

The list is DEC-1595 Amendment A3 point 2, narrowed by Amendment A4: a group that repeats around a
repeat (`(a+)+`, `\d{1,3}(,\d{3})*`) is read and runs within the bound, so it loads, and only the
program ceiling decides what is too large. A3 point 1 keeps loading what JavaScript reads without the
`u` flag at no cost to the bound: an escaped symbol (`\@`, `\:`, `\-` outside a class), a `{` that
opens no valid count, a `}`, and a `]` outside a class are read as themselves, so a released pattern
using them still loads and matches as before. Not refused, and not part of this exception: a pattern
written as a template (`{{trigger.data.rule}}`), which is judged when the run supplies it, and a
helper's literal pattern, which renders empty when the matcher cannot read it (A1 point 2).

**Why no deprecation release.** The bound cannot be given for these constructs. A back-reference and
look-around have no linear-time reading, a pattern past the program ceiling is too large to run
within the step budget, and inline flags, a control escape, an escaped letter that names nothing and
a class range ending in a class have no meaning the matcher can keep. A release that only warned
would have to keep a second matcher beside it. Evaluating the pattern as no match with a load
warning was rejected (DEC-1595, alternative 2): it silently changes what a released automation does,
which is worse than a refusal naming the construct.

**Who is affected, measured 2026-11-17.** The frozen config corpus
(`scripts/baselines/config-corpus/0.30` to `0.47`), `src/admin/` and `examples/` hold no `matches`
condition and no browser `extract.pattern`, so `Config Compatibility` gains no refusal over a frozen
file. One template holds one: baserow's stock count wrote a negative look-ahead, and DEC-1595
Amendment A1 point 6 rewrites it to a pattern the matcher reads with the same answers; the template is
unreleased (no tag carries it). An outside operator's config cannot be measured.

**What an operator changes on upgrade.** Run `sovrium validate` with the new version before stopping
the old server: each refused pattern is reported with its automation, its step, the construct and one way to rewrite it.
The `## Upgrading from 0.47 to 0.48` section of `src/docs/guides/upgrade-rollback.md` names each
construct and the rewrite within the set the matcher reads. Beyond the refusal, the same section
states the runtime change that ships with it: a condition that cannot be judged fails the step it
guards (DEC-1595 Amendment A2 point 1), a browser `extract` that cannot be judged fails its step, and a
helper renders empty.

**What the release does.** The release notes list the refusal once, under breaking changes.

**D4.3 applies.** The upgrade section cited above states the refusal in its refused-configs bullets,
written by `product-specs-architect`, the guide's owner. It is a bullet, not a `Removed | Replace with`
row, since no key is removed, so `Config Compatibility` takes no probe for it.

**Not a precedent.** D2q does not widen D2. It records one refusal on one ground: a literal pattern
the engine cannot run within a bound. The next refusal takes D1's deprecation release unless the
founder signs another named exception here. When the refusal lands on `main`, its row's state changes
to "Landed in" with the release that carries it, in the same change-set.

### D2r — Amendment 2026-11-24: infrastructure and per-user-state keys leave the schema without a deprecation window

**Status: ruled by the founder, 2026-11-24.** The founder ruled that every key below is removed in
one step: refused by `sovrium validate` and `sovrium start` from the release that removes them,
with no deprecation release and no alias. The ground is [ADR-069](./069-schema-declares-business-engine-owns-mechanics.md):
these keys describe how the engine runs an app, or switch off a reader's affordance, rather than
what the app is and does. The ruling covers the four keys of the data-loading plan as well.

**Founder countersignature of the final table:** countersigned by the founder, 2026-11-30, at the
0.48.0 cut, the release that removes them, beside D2m to D2q and D2s. On 2026-11-25 the table gained the rows of the wave-0 triage of
options no code reads and of the product owner's second review (DEC-1620 Amendment A1); it loses
none without a new ruling.

Each removal is refused with a sentence naming the key and its replacement (the per-area
`removed-keys.ts` hints, or a semantic check where the key sits inside an open record), listed in
the `Removed | Replace with` table of the upgrade guide's section for that release, and probed by
`Config Compatibility`. "Landed" holds the release that first refuses the key; it is
filled in the same change-set as the refusal.

| Removed                                                                                                                                       | Replace with                                                                                                                                                                                                                                                                                               | Why no warning release                                                                                                                                                                                                                                           | Landed |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `tables[].allowForceDelete`                                                                                                                   | Nothing: no code ever read it. A record is erased for good with `?permanent=true` on its `DELETE`, admin only, on every table                                                                                                                                                                              | The key never did anything; a warning would describe a behaviour that does not exist                                                                                                                                                                             | 0.48.0 |
| `pages[].viewTransition`                                                                                                                      | Nothing: no code ever read it                                                                                                                                                                                                                                                                              | The key never did anything                                                                                                                                                                                                                                       | 0.48.0 |
| `delay/queue` `props.maxQueueSize`                                                                                                            | Nothing: never enforced; a back-pressure bound is the engine’s                                                                                                                                                                                                                                             | The key never did anything                                                                                                                                                                                                                                       | 0.48.0 |
| `automation/call` `props.waitForCompletion`, `props.timeout`                                                                                  | `mode` (`sync` or `async`) and the step-level `timeout`                                                                                                                                                                                                                                                    | The keys were never read; `mode` already decides                                                                                                                                                                                                                 | 0.48.0 |
| Sidebar-source `refreshMode`, `pollIntervalMs`                                                                                                | Nothing: inherited from the shared data-source spread, never read there; the entries are read when the page is drawn and when a disclosure opens                                                                                                                                                           | The keys never did anything on a sidebar                                                                                                                                                                                                                         | 0.48.0 |
| `ComposerGif.provider`                                                                                                                        | Nothing: it could only be `giphy`; the `connection` decides how the answer is read                                                                                                                                                                                                                         | Inert: no code reads it                                                                                                                                                                                                                                          | 0.48.0 |
| `connections[].props._test.*`                                                                                                                 | Nothing in an app config; the E2E harness seeds expired tokens through its own `connectionTokenSeed` option                                                                                                                                                                                                | A test-only hook in the public contract; no operator config uses it                                                                                                                                                                                              | 0.48.0 |
| `sql-source.pool.max`, `sql-source.pool.idleTimeoutSeconds`                                                                                   | Engine constants: at most 5 connections to one outside database, one idle for 30 s closed                                                                                                                                                                                                                  | Machine tuning; the constants are right for every app                                                                                                                                                                                                            | 0.48.0 |
| `maxPasswordLength` (email-and-password sign-in)                                                                                              | Fixed at 128 characters                                                                                                                                                                                                                                                                                    | A security bound every app should share                                                                                                                                                                                                                          | 0.48.0 |
| `minPasswordLength` below 8                                                                                                                   | Values from 8 up stay accepted; below 8 is refused                                                                                                                                                                                                                                                         | The floor follows current guidance; no measured config sets one                                                                                                                                                                                                  | 0.48.0 |
| `magicLink.expirationMinutes`                                                                                                                 | Fixed 15 minutes, used once                                                                                                                                                                                                                                                                                | A security bound every app should share                                                                                                                                                                                                                          | 0.48.0 |
| `auth.strategies[phone].codeMinutes`                                                                                                          | Fixed 5 minutes and three tries                                                                                                                                                                                                                                                                            | A security bound every app should share                                                                                                                                                                                                                          | 0.48.0 |
| `analytics.respectDoNotTrack`, `analytics.respectGlobalPrivacyControl`                                                                        | Always honoured                                                                                                                                                                                                                                                                                            | A privacy signal is never optional                                                                                                                                                                                                                               | 0.48.0 |
| `analytics.sessionTimeout`                                                                                                                    | Fixed 30 minutes                                                                                                                                                                                                                                                                                           | The industry-standard session window; nothing for the author to decide                                                                                                                                                                                           | 0.48.0 |
| `forms[].antiSpam`                                                                                                                            | Always on: the honeypot on every form, a form in steps included; at most 10 answers per 60 s per visitor, a signed-in submitter counted on her account and an anonymous one on her address (DEC-1628 Amendment A1), and 1000 per form in all                                                               | Protection every public form needs; switching it off is never a business choice                                                                                                                                                                                  | 0.48.0 |
| `comments.spamProtection.honeypot`, `comments.spamProtection.rateLimitPerIp`                                                                  | Always on for guest comments: the honeypot, and at most 5 comments a minute from one address; a table without guest comments has no per-address comment limit. `maxLinksBeforeModeration` and `blockedWords` stay                                                                                          | Protection every public form needs; switching it off is never a business choice                                                                                                                                                                                  | 0.48.0 |
| `autoSave.autoSaveDebounceMs`, `autoSave.showSaveIndicator`                                                                                   | 500 ms after the last keystroke; the indicator is always shown (`saveIndicatorPosition` stays)                                                                                                                                                                                                             | Pacing and a status every reader should see                                                                                                                                                                                                                      | 0.48.0 |
| `languages.persistSelection`                                                                                                                  | The chosen language is always remembered: in the browser, in the cookie the server reads and on a signed-in account                                                                                                                                                                                        | Per-reader state (ADR-069 D4)                                                                                                                                                                                                                                    | 0.48.0 |
| `busyTimes.refresh`                                                                                                                           | Busy times re-read every 5 minutes and when a visitor confirms a time                                                                                                                                                                                                                                      | Pacing, not business                                                                                                                                                                                                                                             | 0.48.0 |
| Table column `sortable`, `filterable`                                                                                                         | The engine decides from the field type: a column sorts and filters unless its field is one of a named list that does not compare (`button`, `json`, `array`, the two attachment types, `rich-text`, `geolocation`, `signature`, `sheet`); over a paged system source, by the `sortKeys` its endpoint names | Affordance switches (ADR-069 D4)                                                                                                                                                                                                                                 | 0.48.0 |
| `dialog.hydrate`                                                                                                                              | Every dialog mounts as an island, keeping the focus inside and giving it back to its trigger (WCAG 2.4.3); only `collapsible` keeps `hydrate`                                                                                                                                                              | A dialog without hydration fails accessibility; there is no correct `false`                                                                                                                                                                                      | 0.48.0 |
| `forms[].onSuccess.delaySeconds`                                                                                                              | A redirect leaves at once, its toast shown on the page it lands on; a fixed 2 s only for an off-site URL beside a toast                                                                                                                                                                                    | Pacing, not business                                                                                                                                                                                                                                             | 0.48.0 |
| `KanbanDrag.persistAction`                                                                                                                    | Nothing: a drop always writes the board’s `kanbanGroupBy` field (and the swimlane field); `drag.onDrop` runs anything else                                                                                                                                                                                 | The key restated what the engine always does                                                                                                                                                                                                                     | 0.48.0 |
| `sidebar.persist`                                                                                                                             | The sidebar’s fold is always remembered, in the `sidebar_state` cookie                                                                                                                                                                                                                                     | Per-reader state (ADR-069 D4)                                                                                                                                                                                                                                    | 0.48.0 |
| `props.provider` on an `ai` step                                                                                                              | `AI_PROVIDER`                                                                                                                                                                                                                                                                                              | The label was never read; the environment already decides                                                                                                                                                                                                        | 0.48.0 |
| `model` on AI actions, AI fields and `agents[]`                                                                                               | `AI_MODEL` for the provider `AI_PROVIDER` selects, that provider’s default when unset (`STT_MODEL`, or `STT_MODEL_FAST` / `STT_MODEL_ACCURATE`, for transcription)                                                                                                                                         | Vendor choice belongs to the operator; no `tier` option replaces it                                                                                                                                                                                              | 0.48.0 |
| `agents[].memory.knowledge.retrievalLimit`, `agents[].memory.knowledge.similarityThreshold`                                                   | `AI_RAG_MAX_RESULTS` (5 when unset), `AI_RAG_SIMILARITY` (0.5 when unset, where an agent used a hard-coded 0.7; set 0.7 to keep it, DEC-1646)                                                                                                                                                              | Already operator variables; two sources for one value                                                                                                                                                                                                            | 0.48.0 |
| `dataSource.searchEngine` (and the `trigram` and `hybrid` values of the search API)                                                           | The engine picks: in the browser when every row fits one records page of 100, past that the database, by word over a `fullTextSearch` field and by substring otherwise                                                                                                                                     | Engine strategy; the right choice depends on row counts the author cannot know                                                                                                                                                                                   | 0.48.0 |
| `dataSource.debounceMs`, `search-input.debounceMs`                                                                                            | A typed query applies 250 ms after the last keystroke, at once on Enter or a paste; none for sort and filter                                                                                                                                                                                               | Pacing                                                                                                                                                                                                                                                           | 0.48.0 |
| `select.clearable`                                                                                                                            | The clear control is drawn once a value is chosen, unless the field is required                                                                                                                                                                                                                            | Affordance switch (ADR-069 D4)                                                                                                                                                                                                                                   | 0.48.0 |
| `pagination.pageSizeOptions`                                                                                                                  | Every numbered grid offers its own `pageSize` among 25, 50 and 100 rows per page; a signed-in reader's choice is kept for her, per page and per grid, with the rest of her grid arrangement                                                                                                                | Per-reader choice (ADR-069 D4)                                                                                                                                                                                                                                   | 0.48.0 |
| `retry.delayMs`, `retry.strategy`; webhook `retry.backoff`, `retry.initialDelay`, `retry.maxDelay`                                            | Exponential back-off with full jitter from 1 s, capped at 60 s, honouring `Retry-After` (`retry.maxAttempts` stays)                                                                                                                                                                                        | Resilience tuning every action should share. The webhook delays are read today (`initialDelay × 2^(attempt−1)`, capped at `maxDelay`, no jitter, no `Retry-After`); the shared policy replaces that curve, and honouring `Retry-After` on a delivery is new work | 0.48.0 |
| `retry` and `timeout` on in-process actions (`date/*`, `data/*`, `crypto/*`, `flow/*`, `filter/continue`, `path/branch`, `automation/return`) | Nothing: these actions cannot fail transiently                                                                                                                                                                                                                                                             | The keys never had an effect on them                                                                                                                                                                                                                             | 0.48.0 |
| `temperature`, `maxTokens` on structured AI actions and AI fields                                                                             | 0, and a budget the engine sizes (agents keep both)                                                                                                                                                                                                                                                        | Structured output needs deterministic settings                                                                                                                                                                                                                   | 0.48.0 |
| `ai-chat` dictation `quality`                                                                                                                 | Fast transcription for dictation; the operator maps the fast tier with `STT_MODEL_FAST`                                                                                                                                                                                                                    | Engine choice for an interactive use                                                                                                                                                                                                                             | 0.48.0 |
| `ai-chat.voiceInput.maxDurationSeconds`                                                                                                       | A dictation lasts at most 300 s                                                                                                                                                                                                                                                                            | Engine bound for an interactive use                                                                                                                                                                                                                              | 0.48.0 |
| `ai-translate` field `temperature`, `maxTokens`                                                                                               | 0, and a budget the engine sizes                                                                                                                                                                                                                                                                           | Structured output needs deterministic settings                                                                                                                                                                                                                   | 0.48.0 |
| `InstanceHealthAction.props.timeoutMs`                                                                                                        | `SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS` (default 10 000)                                                                                                                                                                                                                                                      | Machine tuning, per instance                                                                                                                                                                                                                                     | 0.48.0 |
| Email trigger `limits.messageBytes`, `limits.attachmentBytes`                                                                                 | `SOVRIUM_EMAIL_INBOUND_MAX_BYTES` (default 10 MiB), `SOVRIUM_EMAIL_INBOUND_ATTACHMENT_MAX_BYTES` (default 5 MiB)                                                                                                                                                                                           | Machine limits belong to the operator                                                                                                                                                                                                                            | 0.48.0 |
| Email trigger `limits.perSenderPerHour`, `limits.perDay`                                                                                      | Engine constants 20 and 500                                                                                                                                                                                                                                                                                | Abuse bounds every app should share                                                                                                                                                                                                                              | 0.48.0 |
| `views[].refresh.concurrently`, `views[].refreshOnMigration`                                                                                  | A materialized view that names `refresh.key` is recomputed without blocking its readers; every migration that changes it, or a table it reads, recreates it with fresh rows                                                                                                                                | Database mechanics                                                                                                                                                                                                                                               | 0.48.0 |
| `postgres.accessMethods`                                                                                                                      | `DATABASE_TABLE_ACCESS_METHOD`                                                                                                                                                                                                                                                                             | Machine tuning, per instance                                                                                                                                                                                                                                     | 0.48.0 |
| `sql-source.statementTimeoutMs`                                                                                                               | `SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS` (default 10 000, at most 60 000)                                                                                                                                                                                                                                 | Machine tuning, per instance                                                                                                                                                                                                                                     | 0.48.0 |
| `tables[].activityLog`                                                                                                                        | Always on, recording the changed fields only, kept one year                                                                                                                                                                                                                                                | History of changes is a native capability; recording only the changes keeps it small                                                                                                                                                                             | 0.48.0 |
| `meta.preload`, `meta.dnsPrefetch`, `meta.analytics.providers[].dnsPrefetch`                                                                  | Derived by the engine: preconnect, font preload, `fetchpriority`                                                                                                                                                                                                                                           | Resource hints follow from what the page loads                                                                                                                                                                                                                   | 0.48.0 |
| `fields[].indexed`; `tables[].indexes`                                                                                                        | Indexes derived from views, data sources, row rules, retention, uniqueness and full-text search (at most 8 per table; `sovrium advise` names the overflow)                                                                                                                                                 | Storage mechanics the engine can derive                                                                                                                                                                                                                          | 0.48.0 |
| A unique `tables[].indexes` entry                                                                                                             | The existing `tables[].unique` (same fields), which gains `where` and `name`; no new key                                                                                                                                                                                                                   | Uniqueness is a business rule and stays, under the key that already says so                                                                                                                                                                                      | 0.48.0 |
| `dataSource.refreshMode`                                                                                                                      | Refresh by default: live when signed in, read when the page loads otherwise                                                                                                                                                                                                                                | Loading mechanics (ADR-067)                                                                                                                                                                                                                                      | 0.48.0 |
| `onSuccess.refetch`                                                                                                                           | The write-refresh contract: every component reading what a write changed is refreshed                                                                                                                                                                                                                      | Loading mechanics (ADR-068)                                                                                                                                                                                                                                      | 0.48.0 |
| Sidebar `clientSideNavigation`                                                                                                                | In-page navigation everywhere; `data-no-spa` on a link opts it out                                                                                                                                                                                                                                         | Navigation mechanics (ADR-068)                                                                                                                                                                                                                                   | 0.48.0 |
| `trackNavigation`                                                                                                                             | In-page navigation everywhere                                                                                                                                                                                                                                                                              | Navigation mechanics (ADR-068)                                                                                                                                                                                                                                   | 0.48.0 |
| `refreshMode` on the `comments` component                                                                                                     | Refresh by default, as for `dataSource.refreshMode`                                                                                                                                                                                                                                                        | Loading mechanics (ADR-067)                                                                                                                                                                                                                                      | 0.48.0 |

**The five data-loading rows** belonged to this entry; the data-loading programme (ADR-067,
ADR-068) landed them, in one commit, filled their "Landed" cells, and opened no D2 letter of its
own. The fifth, `refreshMode` on the `comments` component, was handed to it on 2026-11-25 because it is the
same mechanism as `dataSource.refreshMode`, and it removed that one with the others.

**A value deprecation moves with its key.** The in-flight deprecation of an index's `where` that is
not a formula over its table's fields (D1, "Value deprecations in flight") follows the unique index
to `tables[].unique[].where`: the same warning, the same release that refuses it. A non-unique
index's `where` leaves with its key.

**Why no deprecation release, in general.** A warning release would ask every operator to keep, for
one more release, values the engine is about to ignore, for keys whose replacement asks nothing of
them: the engine does the job, or an environment variable they may never need takes it. The per-row
column above gives each row's own ground.

**Who is affected.** Measured per group by the lane that removes it, against the frozen corpus
(`scripts/baselines/config-corpus/0.30` to `0.47`), every template and overlay, and `src/admin/`;
`Config Compatibility` requires every frozen config using a removed key to be refused with the
replacement named. An outside operator's config cannot be measured.

**What the release does.** Each group ships as one `feat(<area>)!:` commit with a `BREAKING CHANGE:`
footer naming the keys, so the release notes list it under breaking changes; the engine work that
replaces a key lands before it, without `!`.

**D4.3 applies.** The upgrade section of `src/docs/guides/upgrade-rollback.md` for the release that
removes them lists every row in its `Removed | Replace with` table, written by
`product-specs-architect`, the guide's owner, in the same change-set as the refusal.

**Not a precedent.** D2r does not widen D2. It records one ground: a key that describes the engine's
mechanics or a reader's own state rather than the app (ADR-069). A key that fails ADR-069's business
test in future is never added, so no later removal needs this ground; the next removal of a business
key takes D1's deprecation release unless the founder signs another named exception here.

### D2s — Amendment 2026-11-26, widened 2026-11-28: no AI road reaches an `instance` action, and a browser run in an action template reads no secret variable, refused without a deprecation window (interim, countersigned 2026-11-30)

**Status: interim, ruled by the product owner; countersigned by the founder, 2026-11-30, at the
0.48.0 cut.** The product owner ruled these refusals on the founder's delegation
([DEC-1664](../../user-stories/decisions.md) point 2, [DEC-1686](../../user-stories/decisions.md)
point 4, [DEC-1687](../../user-stories/decisions.md) point 4), each as an exception to D1 of D2h's
kind: a value refused with no deprecation release. DEC-1664 point 2 and DEC-1686 point 4 say this
text was drafted in the implementer hand-off; it is recorded here at the cut.

**Founder countersignature:** countersigned by the founder, 2026-11-30, at the 0.48.0 cut.

The instance family (`instance/*`, reads included) acts on, or reads, the other apps of the host.
The manual says that no instance action can be granted to an AI agent, whatever the switch says.
Every refusal below is made by `sovrium validate`, at start before any table is migrated, and on a
`--watch` save or a reload, **whatever `SOVRIUM_HOST_ACTIONS` says**. "Reaches" is the one walk
every decode-time step rule shares (DEC-1686 point 1): `path` branches, `loop` bodies, each `$ref`
to an action template with its `$vars` substituted, and each `automation/call`, at any depth, each
template and automation once. Each sentence names the template or automation, the instance step,
what it went through, and what to do.

| Refused from 0.48                                                                                                                                                                                                                                                                                                                                                                     | Replace with                                                                                                          | State            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ---------------- |
| **Superseded by DEC-1741 D4 (0.49): the rule is deleted, with `aiAccess` itself.** An action template or an automation offered with `aiAccess` that reaches an `instance` step: the roads an AI client takes through the MCP server (an action-template tool, an automation tool, and an agent's own MCP client, which reaches this server only through those two) (DEC-1664 point 1) | Remove `aiAccess`, and start the operation from an automation a person or a schedule starts                           | Landed in 0.48.0 |
| **Superseded by DEC-1741 D4 (0.49): the rule is deleted, with `aiAccess` itself.** An automation started by a record event on a table an AI client can write (its `aiAccess` offers a write, an agent's tools write it, a tree offered with `aiAccess` writes it, or an automation so started writes it) that reaches an `instance` step (DEC-1686 point 3)                           | Remove the write from the table's `aiAccess`, or start the operation from a trigger only the team can fire            | Landed in 0.48.0 |
| An `automation-failure` automation that reaches an `instance` step while watching a run an AI client can start: one naming such an automation, or one with no `automations` list while anything is offered to AI clients; a handler is started by whoever can start the run it watches (DEC-1687 point 1)                                                                             | Watch only automations the team starts, or start the operation from a trigger only the team can fire                  | Landed in 0.48.0 |
| A `browser/run` step in an action template whose `goto` reads an `env` variable not declared `secret: false`, including a value an automation passes in `$vars` (DEC-1687 point 2)                                                                                                                                                                                                    | Declare the variable `secret: false` when it holds no credential, or type the secret into the page with a `fill` step | Landed in 0.48.0 |

**Superseded in 0.49 (DEC-1741, 2026-12-05).** `aiAccess` leaves the schema, so the first two
rows have no subject: an AI client connected to an account may start what that account may
start, still under `SOVRIUM_HOST_ACTIONS` and the trigger permission, and action templates are no
longer tools. Their refusals and the MCP withholding below are deleted, not relaxed. The third
row's "a run an AI client can start" now reads as any manual automation the account may start. A
config still carrying `aiAccess` is refused with a migration line under D1, as every removal is;
`Config Compatibility` probes all three of its homes (tables, automations, action templates).

**The agent tool list holds no instance action** (DEC-338 point 4(d)). The MCP server also withholds
a template or automation the first row refuses: it is not listed, and a call naming it answers `Tool
not found`, for every caller (DEC-1664 point 1(b)). That changes no config's validity and is not
part of this exception.

**Not part of this exception**, because no config that works stops working: the `ssh` and `transfer`
rules read through the same walk, the `app/seed` withholding, a template `goto` to a host outside
`allowedHosts`, the 10,000-step expansion bound, and the way a browser step's addresses are shown in
a run. A cycle of templates follows D1 as written: 0.48 warns, 0.49 still warns, and 0.50 refuses it
(DEC-1687 point 5, moved from 0.49 by DEC-1749).

**Why no deprecation release.** Each value refused is one a release accepts, so its refusal is an
exception to D1, not outside it (the test DEC-1647 applied). The manual gives instance actions to
the team and to no AI client, and a config that says otherwise contradicts it, so it has no meaning
to keep for a release. For the browser row, a step in a template follows the start-up check the same
step follows in an automation.

**Who is affected, read 2026-11-26 and 2026-11-28.** No template or example holds an `instance`
step. An outside operator's config cannot be measured.

**D4.3 applies.** The `## Upgrading from 0.47 to 0.48` section of
`src/docs/guides/upgrade-rollback.md` states each refusal as a bullet under its refused-configs
heading, written by `product-specs-architect`, the guide's owner. No key is removed, so they are
bullets rather than `Removed | Replace with` rows and `Config Compatibility` takes no probe for them;
the E2E criteria APP-AUTOMATION-ACTION-INSTANCE-GATE-008 to 014 and
APP-AUTOMATION-ACTION-BROWSER-RUN-027 pin them instead.

**Not a precedent.** D2s does not widen D2. It records refusals on two grounds: an `instance` step
is started by the team and never by an AI client; and a browser address reads no secret variable, in
a template as in an automation. The next refusal takes D1's deprecation release unless the founder
signs another named exception here.

### D2t — Amendment 2026-12-16: a sign-in client step reachable from a start anyone can make, refused without a warning release

**Status: ruled by the founder, 2026-12-16.** He classed this refusal as a hardening and chose an
immediate refusal over a warning release. [DEC-1860](../../user-stories/decisions.md) records the
ruling and waives D1's warning release for this refusal only.

| Refused from 0.51                                                                                                                                                                                | Replace with                                                                                                                                    | State                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| An automation whose `auth/registerOAuthClient`, `auth/rotateOAuthClientSecret` or `auth/deleteOAuthClient` step can run from a start anyone can make, refused by `sovrium validate` and at start | A shared-secret `auth` (`bearer`, `apiKey`, `hmac`, `basic`) or an admin `session` on the webhook, or the step moved behind an admin-only start | refused from 0.51.0, never warned |

**Changelog and guide.** The public changelog lists the refusal. 0.51 has four refusals with no
warning first: this one and the three of D2u, D2v and D2w. All four are listed in
`src/docs/guides/upgrade-0-51-refused.md`, the page of configs 0.51 refuses.

**Not a precedent.** D2t does not widen D2. The next refusal takes D1's warning release unless the
founder signs another named exception here.

### D2u — Amendment 2026-12-22: a page file path that leaves the project folder, refused without a warning release

**Status: approved by the founder, 2026-12-22.** [DEC-2005](../../user-stories/decisions.md) records
his go on confining the reads to the project folder; its point 6, "No warning release first", is the
exception approved here.

| Refused from 0.51                                                                                                                                                                                                                                                   | Replace with                                                                                                                       | State                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| A page's `htmlSrc`, `markdown.file`, `source.file` or `contentDir.directory` that is absolute (a leading `/`, a drive letter, `~`, a backslash) or holds a `..` segment, a folder listed under `sharedFolders` included, refused by `sovrium validate` and at start | The file or the folder copied into the app, and its path written from the folder that holds the config, such as `content/about.md` | refused from 0.51.0, never warned |

**Why no warning release.** The rule sets the boundary of what a page may read: the folder that holds
the config. A config it refuses already failed `sovrium bundle`, and the fix is one copy and one
relative path, named in the refusal and in the upgrade guide (DEC-2005 point 6).

**Changelog and guide.** The public changelog lists the refusal. No key is removed, so the guide
states it as a bullet and `Config Compatibility` takes no probe for it.

**Added 2026-12-23: page files drawn as missing, with no warning release.** The founder approved, for
0.51.0, two more changes to what a page reads (DEC-2005, Amendment 1, points 1 and 2). Neither is a
refusal: the config still loads and the app starts, so 0.51 keeps four refusals with no warning first
(D2t). These files draw or answer as a missing file does:

| Drawn as missing from 0.51                                                                                                                                             | What the owner of the app does                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| For any of the four keys, links followed: a file or folder whose path below the project folder holds a name starting with a dot, or a file in the app's data directory | Moves it to an ordinary folder of the app, and corrects its path    |
| A file whose real name does not end in `.html` or `.htm`, when `htmlSrc` is filled by a value, from the page address (`$param`, `$query`) or from a record (`$record`) | Renames the file, or writes its path in full: that keeps any ending |

`sovrium validate` warns about the first when the path is written in full.
`src/docs/guides/upgrade-0-51-files.md` states both as bullets.

**Not a precedent.** D2u does not widen D2. The next refusal takes D1's warning release unless the
founder signs another named exception here, and the next page file drawn as missing with no warning
release needs an approval of its own.

### D2v — Amendment 2026-12-22: a config that reads a variable the server keeps for itself, refused without a warning release

**Status: recorded in [DEC-2008](../../user-stories/decisions.md)**, whose status line reads "Accepted
(product owner; founder go of 2026-12-22 for both changes)" and whose point 5 reads: "No release of
warning first. A config that reads a listed variable stops starting on upgrade; the upgrade guide
names it with its fix."

| Refused from 0.51                                                                                                                                                                                 | Replace with                                                                                | State                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------- |
| A config that reads a variable on the closed list the server keeps for itself, through `$env.<KEY>` anywhere or `env.<KEY>` in a code step, refused by `sovrium validate`, at start and on reload | A variable declared under a name of the app's own, set on the server, and read by that name | refused from 0.51.0, never warned |

**Scope.** The list is `src/domain/models/app/env-reserved-variables.ts`. Declaring a listed variable
under `env` stays valid; reading it does not (DEC-2008 point 1). The settings and provider key names
of DEC-2008 point 4 stay readable.

**Why no warning release.** A config reads the app's own variables; the list names the ones the person
who runs the server sets for it. DEC-2008 point 5 rules the refusal immediate, and the refusal names
the place, the variable and the remedy.

**Changelog and guide.** The public changelog lists the refusal. No key is removed, so the guide
states it as a bullet and `Config Compatibility` takes no probe for it.

**Not a precedent.** D2v does not widen D2. The next refusal takes D1's warning release unless the
founder signs another named exception here.

### D2w — Amendment 2026-12-22: under `SOVRIUM_PROJECT_DIR`, a config file or a `$ref` that lands outside the project folder through a symbolic link, refused without a warning release

**Status: approved by the founder, 2026-12-22**, who countersigned this refusal in 0.51 with no
warning release.

| Refused from 0.51                                                                                                         | Replace with                                                                                               | State                             |
| ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------- |
| With `SOVRIUM_PROJECT_DIR` set, a config file or a `$ref` that reaches a file outside that folder through a symbolic link | The file itself in place of the link or, for a `$ref` only, the file's folder listed under `sharedFolders` | refused from 0.51.0, never warned |

**Scope.** Without `SOVRIUM_PROJECT_DIR` nothing is confined and nothing changes. A link that lands
inside the folder is accepted, and so is a project folder itself named through a link, such as `/tmp`
or `/var` on macOS (`CLI-COMMANDS-START-019` to `-021`).

**Why no warning release.** The project folder is the boundary the variable already sets for the whole
config graph. A path counts where it lands, as it does for the folders listed under `sharedFolders`,
and the fix is one file or one listed folder.

**Changelog and guide.** The public changelog lists the refusal. No key is removed, so the guide
states it as a bullet and `Config Compatibility` takes no probe for it.

**Not a precedent.** D2w does not widen D2. The next refusal takes D1's warning release unless the
founder signs another named exception here.

### D3 — A compatibility corpus holds every published config

`Config Compatibility` (`scripts/drift/check-config-compatibility.ts`, inside the Global Drift
Check, `--skip-config-compat`, ENFORCING) runs `sovrium validate` over:

- **live** — every template's `app.yaml` and `app.ts`, and the README quick-start: must be
  valid;
- **frozen** — the public example configs of each past release, `$ref`-resolved into
  `scripts/baselines/config-corpus/<version>/`, beside a copy of the skill directories and asset
  files they name, each held to a sha256 in `scripts/baselines/config-corpus.json`: must validate,
  or be refused with every problem naming its replacement;
- **probes** — one config per row of the removed-key tables in every upgrade-guide section from
  the oldest frozen release on, across every `src/docs/guides/upgrade-*.md` page (the notes are
  split one page per release since 2026-12-20; the gate globs them): must be
  refused citing the row's replacement, beside a control without the key that must be valid. A
  row with no probe, a probe with no row, and a row listed twice all fail.

A bare `Unknown property` with only the accepted-keys list fails the gate. A frozen snapshot is
never edited: a snapshot that stops validating is the evidence the gate keeps.

### D4 — The release runbook freezes the corpus and checks the deprecations

At every release cut, the release process:

1. **Freezes the release's public configs**:
   `bun run scripts/drift/check-config-compatibility.ts --freeze <x.y>` (or
   `--freeze <x.y> --from-ref v<x.y.z>` after the tag). The command refuses a version already
   frozen.
2. **Checks the deprecation window**: every `DEPRECATED_KEYS` entry whose `removedIn` is the
   release being cut is either removed in this release (D1 step 2) or has its `removedIn`
   moved to a later release. An entry whose `removedIn` is already past is a defect. Since 2026-12-13 `Refusal Version Drift` (D1a) fails
   the tree on such an entry, and on a value deprecation's warning or manual line, from the first
   commit that makes the next release a minor, so this step finds nothing left to do.
3. **Checks the upgrade guide**: every key removed in the release appears in a
   `Removed | Replace with` table of the guide's section for it — which `Config Compatibility`
   then probes.

This rule lives here and in `docs/architecture/claude-md/commits-and-releases.md`; the
release-manager agent's own runbook is maintained by `agent-maintainer`, which carries it into
the agent file.

## The mechanism, and what is not built yet

| Piece                                                                                                                                                              | State                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `DEPRECATED_KEYS` + `collectDeprecationWarnings` (walks the parsed config before decode — a deprecated key decodes, so the excess-property reporter never sees it) | Shipped, empty, unit-tested                                                                       |
| Printing the warnings from `sovrium validate` and `sovrium start`                                                                                                  | Not wired: the GREEN step of `specs/cli/config-deprecations.spec.ts`, owned by `spec-implementer` |
| `Config Compatibility` gate and the frozen 0.30 / 0.31 corpus                                                                                                      | Shipped, enforcing                                                                                |

The spec the wiring answers to, so `product-specs-architect` can write it and `spec-implementer`
turn it GREEN:

- **GIVEN** a config using a key listed in `DEPRECATED_KEYS`, **WHEN** `sovrium validate` runs,
  **THEN** it exits 0, prints `Valid configuration`, and prints one warning per occurrence that
  names the path, the replacement and the `removedIn` release.
- **GIVEN** the same config, **WHEN** `sovrium start` boots it, **THEN** the app starts and the
  same warnings appear once in the startup output.
- **GIVEN** a config with no deprecated key, **THEN** neither command prints a deprecation line.

The spec needs a fixture entry (the production table is empty); injecting one is part of the
GREEN design, not of this ADR.

## Consequences

- **An operator gets one release of notice** before a key they use is refused, and the refusal
  then names the replacement. Removals cost one more release of carrying the old key.
- **A removal without a migration message cannot ship**: the corpus and the probes fail it.
- **The corpus grows by one frozen directory per release** (about 1 MB of resolved YAML each).
  Pruning a version is a founder decision recorded here, never a way to make the gate green.
- **The gate cannot see past `validate`'s first failing phase**: a frozen config refused for one
  reason may hide a second break until the first is fixed. Runtime behaviour of a config that
  still validates is not compared.

## Enforcement

| Rule                                                                      | Enforced by                                                                                                                                                                               |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Every published config valid or refused naming its replacement            | `Config Compatibility` (mechanical)                                                                                                                                                       |
| No frozen snapshot edited                                                 | `Config Compatibility` manifest digests (mechanical)                                                                                                                                      |
| Every guide removed-key row probed, every probe tied to a row             | `Config Compatibility` (mechanical)                                                                                                                                                       |
| Every `DEPRECATED_KEYS` entry names a replacement and a later `removedIn` | `app-deprecated-keys.test.ts` (mechanical)                                                                                                                                                |
| One deprecation release before a removal                                  | Review + the release runbook (D4) — **not mechanical**: no gate can tell a removal that skipped deprecation from one that did not, since the deprecated key is gone from the tree by then |
| No release carries a promise of a refusal for itself or an earlier one    | `Refusal Version Drift` (mechanical, D1a): the version a warning, a constant or a manual line names, against the release being cut                                                        |

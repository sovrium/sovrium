# Template Helper Surface

Handlebars template helpers are declared **twice**, in two layers that cannot
import each other, and the two declarations answer different questions:

| #   | Declaration               | Where                                                | Answers                                             |
| --- | ------------------------- | ---------------------------------------------------- | --------------------------------------------------- |
| 1   | The `*_HELPERS` constants | `src/domain/models/app/automations/template.ts`      | What an operator may **write** in a template string |
| 2   | `hbs.registerHelper(…)`   | `src/infrastructure/templates/handlebars-helpers.ts` | What the engine can actually **evaluate**           |

## Rationale

Declaration 1 is the domain layer's statement of the template vocabulary: a
list of names, exported as `ALL_HELPERS` and narrowed to the `TemplateHelper`
union type. Declaration 2 is the infrastructure layer imperatively mutating a
Handlebars instance — it needs real function bodies, which a list of names
cannot produce.

Neither layer may import the other (domain must not depend on infrastructure),
which is what leaves the coupling unenforced by the type system.

## The failure mode

Unlike the sibling [code-action sandbox surface](code-action-sandbox-surface.md),
where both drift directions are loud, this one fails **silently in every
direction that matters** — three independent gates are all open:

1. **Config validation does not check it.** `TemplateStringSchema` is a bare
   `Schema.String`. A template naming any helper — real or imaginary — decodes
   cleanly.
2. **Boot does not check it.** Nothing walks templates against `ALL_HELPERS`.
   The constant's only consumers are its own unit test and one prose mention in
   the user-story docs.
3. **Runtime swallows the error.** `template-engine.ts` returns the raw template
   string on compile failure and on helper failure alike, logged only under
   `DEBUG=sovrium:templates`.

So an operator who writes

```handlebars
{{toTimezone createdAt 'Europe/Paris'}}
```

gets no config error, no boot error, no runtime error, and no log line — just a
wrong value in production. That was not hypothetical: `toTimezone` was declared
in `DATE_HELPERS` and never implemented, for as long as the constant existed.
The name has since been deleted (see "How the 60 were resolved"), and this check
is what now stops the next one being added.

The mirror direction — registered but undeclared — is less dangerous but still
real: the helper works, and no operator can discover it from the schema, because
the schema is where the vocabulary is supposed to live.

## Enforcement

`Template Helper Drift` — `scripts/drift/check-template-helpers-drift.ts`, run by
`bun run quality` inside the Global Drift Check gate (`scripts/quality/check-drift.ts`);
skip flag `--skip-template-helpers-drift`.

Both declarations are read from the **TypeScript AST**, never from a regex over
source text. A regex over `registerHelper\(` silently misses a renamed receiver
or a wrapper registration and reports green — the same reasoning that governs
`check-sandbox-globals-drift.ts`.

Two assertions, reported together rather than fail-fast (renaming a helper trips
both at once, and short-circuiting would cost two remediation rounds):

1. **Declared → registered** — every name in every `*_HELPERS` constant is
   `registerHelper`'d. This is the silent wrong-value bug.
2. **Registered → declared** — every registered helper appears in **exactly
   one** `*_HELPERS` constant. Handlebars' own built-ins (`if`, `each`,
   `lookup`, …) are exempt: they ship with the engine, and claiming them in a
   Sovrium category constant would misreport where they come from.

`ALL_HELPERS` is excluded from extraction — it is a spread aggregate of the
category constants, not a declaration, and counting it would double every entry.

**Anti-vacuity floors.** Every assertion reports over an AST-extracted list, so
an extractor that silently returns nothing would make "no drift found"
technically true and meaningless. Three guards in this repo were found passing
vacuously in a single week, so the check fails **loud** below
`MIN_HELPER_CONSTANTS` / `MIN_DECLARED_HELPERS` / `MIN_REGISTERED_HELPERS`.
These catch collapse, not shrinkage; they are set well below current counts.

## Current status: ENFORCING

Any census finding fails the build. The check shipped **report-only** because
60 of 130 declared helpers were unregistered — 46% of the advertised vocabulary
did not exist — and gating a gap that size would have turned the check into a
permanent skip flag, the outcome it exists to prevent.

The implement-or-delete pass closed the gap and the gate flipped as planned.
**131 of 131 declared helpers are registered, and every registered helper is
declared exactly once.** (The pass itself closed at 129; `subtractMinutes` and
`subtractYears` were added afterwards to square the `add*`/`subtract*` grid,
and both sides had to move together because the gate is bidirectional.)

### How the 60 were resolved

The rule was **implement what is cheap, delete the rest** — applied per name,
not per category.

**54 implemented.** Every date helper is now backed by the token core in
`src/domain/kernel/format/date-tokens.ts`, which also let the six pre-existing date
helpers be rebuilt: `formatDate` no longer renders `0303` for `MMMM`, lowercase
`yyyy`/`dd` work, and the whole family gained optional trailing `timezone` and
`locale` arguments. The rest were one-liners over existing machinery (string
and array operations, the plural `extract*` forms, object subsetting).

Several implementations are deliberate **aliases** of an existing helper —
`replaceAll` of `replace`, `count` of `length`, `includes` of `contains`,
`ifEmpty` of `default`, `toString`/`toNumber`/`toBoolean` of
`string`/`number`/`boolean`, `encodeUriComponent` of `encodeUri`. An alias
costs one line, and the alternative is an author typing the name they expect
and getting silence, since nothing validates helper names at config time.

**6 deleted**, because a name that teaches a wrong model is worse than a gap:

| Deleted                | Why                                                                                                                         |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `toTimezone`           | An instant carries no zone, so "convert" returning an instant is a no-op. Subsumed by `formatDate`'s timezone argument.     |
| `isBefore` / `isAfter` | A third spelling of ordered comparison, alongside `{{gt}}`/`{{lt}}` here and `greaterThan`/`lessThan` in a condition group. |
| `sortAsc` / `sortDesc` | Duplicate the `data/sort` action.                                                                                           |
| `random`               | Non-deterministic in a surface whose output lands in run history, making runs unreproducible.                               |

## Adding a helper

1. Register it in `handlebars-helpers.ts` (real implementation).
2. Add its name to exactly one `*_HELPERS` constant in `template.ts`.
3. Add a unit test in `handlebars-helpers*.test.ts` — the check proves the name
   resolves, never that it works. See "What this does not cover".
4. Run `bun run scripts/drift/check-template-helpers-drift.ts`.

Removing one runs steps 1–2 in reverse, in the same change-set.

**Register with a LITERAL name.** The extractor recognises only a string
literal as the first argument of `registerHelper`. A name passed through a
variable — a loop, or a `registerShift(hbs, name, …)` wrapper — is invisible to
the check and reports as unregistered. This is not hypothetical: the eight
`add*`/`subtract*` date helpers were first written that way and the gate caught
all eight. Factor the shared _body_ into a closure if you like; keep the
_names_ literal at the call site.

## A data key named like a helper

A bare `{{now}}`, `{{at}}`, `{{count}}`, `{{first}}`, `{{last}}` or `{{number}}` calls the helper,
even when the template's data holds a key of that name. The email or document then prints something
else, or nothing, with no error. Do not name a data key like a registered helper. When the name is
not yours to change, read it through a path, which never calls a helper: `{{data.count}}`,
`{{this.count}}`.

## What this does not cover

Name registration only, never **behaviour**. The check proves a name is bound to
some function; it says nothing about arity, argument order, return type, or
whether the implementation is correct. `{{addDays x}}` with a missing argument
registers, resolves, and still produces garbage.

That half is covered by unit tests in
`src/infrastructure/templates/handlebars-helpers*.test.ts`, which exercise every
helper through the **real Handlebars boundary** rather than calling the
implementations directly. The distinction matters more than it looks: Handlebars
appends its own `options` hash as the last argument of every invocation, and a
helper with an optional trailing parameter receives that object _in the
parameter's place_ when the author omits it. Four shipped helpers were rendering
`{"name":"truncate","hash":{},...}` straight into production output — a green
census the whole time. Only a render-level test sees that, which is why
`dropOptions` exists and why new helpers must be tested through `render`, never
by direct call.

It also does not verify that any **template in a shipped config** only uses
declared helpers — that would require walking every `TemplateString` in every
app config against the vocabulary. Tightening `TemplateStringSchema` from a bare
`Schema.String` to something that parses helper names is the real fix for the
operator-facing half, and is not attempted here.

## Related

- `docs/architecture/patterns/code-action-sandbox-surface.md` — the sibling
  two-declaration surface on the same automations feature, with the same
  cross-layer non-importability and a louder failure mode
- `docs/user-stories/as-developer/automations/template-helpers.md` — the
  operator-facing documentation of the vocabulary

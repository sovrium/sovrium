# ADR 069: The App Schema Declares the Business; the Engine Owns the Mechanics

**Status**: Accepted
**Date**: 2026-11-24
**Decision Makers**: Founder, `repo-toolchain-architect`, `product-specs-architect`
**Related**: [ADR-023](./023-performance-first-default-ecoconception-opt-in.md) (D3 and D5 are cases of this ADR) · [ADR-039](./039-config-stability-on-0x.md) D2r (the keys this ADR removes, refused without a deprecation window) · ADR-067 "The engine owns data loading, through a page data plan" and ADR-068 "The write-refresh contract and engine-owned navigation" (cases of this ADR, written in parallel; named here without a link so this record does not depend on their text) · [ADR-022](./022-admin-dashboard-operational-data-console.md) (config-as-code, no editor) · `.claude/DOCS-SYNC.md`

---

## Context

Sovrium reads a config file and runs the app it describes. Over 0.30 to 0.47 the app schema
gathered about thirty option families that do not describe the app at all. They tune how the
engine runs it: indexes, debounce delays, retry shapes and back-off, connection pools, statement
timeouts, resource hints, island hydration, the search engine, the AI provider, model and
temperature, anti-spam and privacy-signal switches, password bounds. A second group only switches
off an affordance every reader should have: a column that cannot be sorted or filtered, a page-size
menu, a select that cannot be cleared, a language choice that is not remembered.

Each one was added for a good local reason. Together they cost three things:

1. **The author answers questions they cannot answer.** A person describing a CRM does not know
   what debounce, pool size or similarity threshold their traffic needs, and the AI that writes
   the config for them knows less. A wrong value is silent: the app still starts, slower or less
   safe.
2. **The engine cannot improve.** A tuning value written into thousands of configs freezes the
   behaviour it tunes. A better retry policy, a derived index or a new search strategy has to
   respect every value someone once wrote.
3. **The contract widens with no business meaning.** Every key is public surface under ADR-039: it
   must be documented, probed, deprecated and carried. A key that describes the machine rather
   than the business pays that cost for nothing an operator's customer can see.

So the schema should declare only what the app is and does. Performance, security and front-end
personalisation become native engine behaviour, and operator tuning lives in environment variables.

## Decision

### D1 — The schema declares what the app is and does

A schema key exists when it states something about the business the app serves: its data and how
records relate, who may see and do what, its pages and what they show, its automations and what
they do, its copy, its brand, its integrations with named outside systems. Removing the key
would make a different app.

### D2 — The engine decides how and when

How data is stored, indexed, fetched, cached, refreshed, retried, paced, hydrated and navigated is
the engine's decision, made from what the schema declares and from what it measures. The engine
derives it (indexes from views, data sources, row rules, uniqueness and search declarations; a
search strategy from how many rows a component reads) or fixes it to a value chosen for
everyone (a back-off with jitter that honours `Retry-After`, a password ceiling, a link lifetime).
Security and privacy measures that every app should have are always on: they are not options
(Do Not Track and Global Privacy Control are always honoured; anti-spam on public forms always
runs).

ADR-067 and ADR-068 are cases of this decision for data loading, refresh after a write and
in-page navigation.

### D3 — Operator tuning is an environment variable

A value that depends on the machine, the traffic or the vendor the operator runs (which AI
provider and model, a statement timeout, a table access method, an inbound mail size limit) is
an environment variable, read through `src/domain/models/process-env/`, never a schema key. It
belongs to whoever runs the instance, not to whoever describes the app, and two instances of the
same app may set it differently. This is the rule ADR-023 D5 already applied to `ECO_*`.

An environment variable is added only when operators genuinely need different values. When one
value is right for everyone, the engine uses it as a constant (D2) and no variable is added.

### D4 — Per-user UI state is engine behaviour, never config

Column order and width, sort, filters, page size, collapsed sections, the chosen language: what a
reader arranges for themselves is remembered by the engine per reader (a per-user view-state store
included in the GDPR export and erasure), and every affordance that makes such an arrangement
possible is present by default. The schema never switches one off (`sortable: false`,
`filterable: false`, `clearable: false`, `persistSelection: false`) and never lists the choices
offered (`pageSizeOptions`). Where an affordance cannot apply, the engine decides that from what it
knows (a field type that cannot be sorted, a required select that cannot be cleared).

### The business test

Before adding a schema key, the author of the change answers three questions:

1. **Would the owner of the business recognise it** as a statement about their app, in their own
   words? "Invoices are numbered per year" passes; "debounce 300 ms" does not.
2. **Would two operators running the same app want different values** because their machines,
   traffic or vendors differ? Then it is an environment variable (D3).
3. **Is there one value that is right for everyone**, or a value the engine can derive from what
   the schema already says? Then it is engine behaviour (D2), and no key is added.

A key that passes question 1 and fails neither 2 nor 3 belongs in the schema. Anything else does
not, and the change adds the behaviour to the engine or the variable to the environment instead.

### Infrastructure name patterns

A key whose name says it tunes the machine is presumed to fail the business test. The patterns,
matched case-sensitively on camelCase key names:

| Kind                  | Examples of matching names                                                                                |
| --------------------- | --------------------------------------------------------------------------------------------------------- |
| Duration or size unit | `…Ms`, `…Seconds`, `…Minutes`, `…Bytes`                                                                   |
| Pacing and resilience | `debounce…`, `throttle…`, `retry`, `backoff`, `…Delay`, `timeout…`, `concurrency`, `concurrently`, `pool` |
| Storage and query     | `indexed`, `indexes`, `accessMethods`, `searchEngine`, `cache…`                                           |
| Loading and rendering | `hydrate`, `preload`, `prefetch`, `dnsPrefetch`, `refresh…`, `refetch`                                    |
| Vendor and model      | `provider`, `model`, `temperature`, `maxTokens`                                                           |
| Affordance switches   | `sortable`, `filterable`, `clearable`, `persistSelection`, `pageSizeOptions`                              |

This table states the intent. The exact pattern list and the keys it currently matches are the
`Infrastructure Key Census` gate's (inside the Global Drift Check); read them there, not here.

### The allow-list escape hatch

Some keys match a pattern and still pass the business test: a reminder's delay before an
appointment is a business rule, and a stored view a business wants refreshed nightly says
something about the business. Such a key stays, with a `business` row in
`scripts/baselines/infrastructure-key-allowlist.json` giving its path and a one-line reason a
reviewer can check. A key on its way out carries a `pending-removal` row naming the ADR-039 D2r
entry that removes it; those rows only drain, and the census refuses any new one once the
removal programme ends. A new key matching a pattern with no row fails the gate: the change
either passes the business test in writing or does not add the key.

## Consequences

- **The schema shrinks** by the keys listed in ADR-039 D2r, each refused in the release that
  removes them with a message naming its replacement, without a deprecation release (founder
  ruling, 2026-11-24).
- **The engine carries more decisions**: derived indexes, a search strategy, refresh by default,
  a shared retry policy, a per-user view-state store. Each needs its own specs before its key is
  removed, which is why the removals are sequenced after the engine work that replaces them.
- **Operators gain a few environment variables** (`AI_MODEL`, a table access method, a SQL source
  statement timeout, inbound mail size limits). Each is documented with the others in the CLI's
  environment-variable manual.
- **An author loses the ability to slow down or weaken one app on purpose.** That is accepted: an
  operator who needs a different value for their machine has an environment variable, and an
  app author has no business reason to set one.
- **The rule is enforced at the name level only.** A tuning key named like a business key passes
  the census; review against the business test is the rest of the enforcement.

## Alternatives rejected

### Keep the keys, document recommended values

Rejected. It keeps every cost in the Context section: the author still has to choose, the engine
still cannot improve past a written value, and the contract still carries the key.

### Keep the keys as optional overrides with engine defaults

Rejected. An override written once is frozen forever, and templates and AI-written configs copy
overrides they do not need. The engine stops being free to change the behaviour, which is the
point of moving it there.

### Move every tuning key to environment variables

Rejected. Most of them need no variable at all: one value is right for everyone (D2). A variable
per former key would move the same burden from the author to the operator and multiply the
environment surface ADR-023 D6 asks to keep small.

### Deprecate first, remove in a later release (ADR-039 D1)

Rejected for these keys by the founder (2026-11-24), recorded as ADR-039 D2r. A deprecation
release would ask every operator to keep tuning values the engine is about to ignore, for keys
whose replacement needs no action from them.

### Enforce by review only

Rejected. Review let thirty families in. The census makes a new infrastructure-named key a
decision someone writes down rather than a default.

## Enforcement

| Rule                                                        | Enforced by                                                                                      |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| No new key matching an infrastructure pattern without a row | `Infrastructure Key Census` (mechanical, enforcing)                                              |
| `pending-removal` rows only drain                           | `Infrastructure Key Census` (mechanical)                                                         |
| A removed key is refused naming its replacement             | `Config Compatibility` probes and the per-area `removed-keys.ts` hints (mechanical)              |
| A key passes the business test                              | Review by `product-specs-architect` (schema owner) — **not mechanical** beyond the name patterns |
| Operator tuning lives in `process-env`, never the schema    | Review; the census catches the common names                                                      |

## Review

2027-05-24, or earlier if the census allow-list grows `business` rows faster than the schema
grows keys.

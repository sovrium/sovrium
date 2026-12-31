# ADR 014: Groups as Canonical Term (Teams Reserved for Better Auth Internals)

**Status**: Accepted
**Date**: 2026-05-19
**Decision Makers**: Architecture Review
**Related**: [Authorization Strategy (ADR-005)](./005-authorization-strategy.md), [Table Permission Configuration (ADR-006)](./006-table-permission-configuration.md)

---

## Context

Sovrium's user-facing schema exposes group membership under the canonical key `auth.groups` (see `src/domain/models/app/auth/index.ts:362`), referenced in permission arrays with the `group:` prefix (e.g., `['admin', 'group:marketing']`). The domain model, the public API surface, the YAML config language, and the permission resolution rule (most-permissive-wins across role + groups) are all expressed in terms of "groups."

Under the hood, the authentication infrastructure layer uses Better Auth, which models the same concept as **Teams** inside its **Organization plugin** (`src/infrastructure/auth/better-auth/schema.ts`, with `Team` and `TeamMember` types). When a schema author declares `auth.groups: [...]`, the Better Auth adapter provisions corresponding Team rows internally — but the user-facing vocabulary is still "groups."

This split has been correct on the code surface from the start: the domain layer is consistent (`auth.groups`), the infrastructure layer is consistent (Better Auth `Team`). The drift is in **documentation**. `docs/user-stories/` had the two terms intermingled in user-facing prose, examples, table headers, and acceptance-criteria language. The most visible example is `docs/user-stories/as-developer/authentication/teams-groups.md` — a file whose very name straddles both terms, and whose user stories carry the awkward ID prefix `US-AUTH-TEAMS-GROUPS-*` while their acceptance criteria use `APP-AUTH-GROUPS-*`.

The cost of leaving this drift is real: schema authors reading the docs cannot tell whether "team" is a distinct concept from "group," whether Better Auth's organization plugin surfaces a parallel API, or whether they should write `auth.teams` instead of `auth.groups`. The cost of fixing it is mechanical: rename the file, sweep the prose, and lock the convention in an ADR.

---

## Decisions

> **Amended 2026-12-23** ([ADR-185](./185-customer-organisations-on-better-auth.md) D7). **Groups are instance-wide.** Their teams live on the
> reserved organisation `sovrium-org`, in an app that serves many customer organisations too: there it
> holds groups only, is never active and is never listed. Staff give groups, a customer has none of
> her own, and a group grants inside the caller's organisation, never across it. The vocabulary below
> is unchanged.

### D1: "Groups" is the canonical user-facing term

Every user-facing surface uses "group" / "Group" / "GROUP":

- User-story prose, acceptance criteria, table headers, YAML examples, CLI flags, admin-dashboard labels, error messages, REST/JSON property names returned to API consumers.
- Permission arrays already follow this: `['admin', 'group:marketing']` (never `team:marketing`).
- Schema config: `auth.groups: [...]` (never `auth.teams`).
- New user-story authors documenting RBAC features use "group" exclusively.

### D2: "Teams" is reserved for Better Auth internal vocabulary

The terms "Team" and "TeamMember" remain in use **only** within `src/infrastructure/auth/better-auth/` (schema definitions, plugin wiring, adapter glue). They are Better Auth's vocabulary, not Sovrium's, and renaming them inside the infrastructure layer would diverge from upstream documentation without benefit.

Where prose has to mention Better Auth as the underlying implementation — for example, in a user story explaining "groups are provisioned as Better Auth Teams under the hood" — "Team" is preserved as a proper-noun reference to Better Auth's model. This is the **only** legitimate use of "Team" in user-facing docs.

### D3: Translation boundary is implicit at the auth port

There is no explicit `GroupsToTeamsAdapter` class today and we are not adding one. The Better Auth adapter at `src/infrastructure/auth/better-auth/` consumes `auth.groups: [...]` from the Sovrium app schema directly and provisions Better Auth Team rows. The boundary is the import boundary: code inside `src/infrastructure/auth/better-auth/` may speak "Team"; code outside speaks "group."

If a future refactor extracts an explicit adapter, it goes in `src/infrastructure/auth/better-auth/groups-adapter.ts` and is the only file outside the existing Better Auth tree allowed to use "Team" in identifiers.

### D4: File and identifier renames (completed in two passes)

- `docs/user-stories/as-developer/authentication/teams-groups.md` → `groups.md`.
- **Update 2026-05-19**: User-story IDs were renamed `US-AUTH-TEAMS-GROUPS-NNN` → `US-AUTH-GROUPS-NNN`, and the spec directory `specs/authentication/teams-groups/` was renamed to `specs/authentication/groups/`, to satisfy the path-derived US-ID validator in `scripts/progress/check-progress.ts` (which enforces `US-{FEATURE}-NNN` from the file path). Spec filenames already used "groups" terminology, so only the directory name and the `test.describe()` headers changed. Spec IDs (`APP-AUTH-GROUPS-NNN`, `API-AUTH-GROUPS-NNN`) were already canonical and are unchanged.
- The original D4 deferral ("user-story IDs and spec directory are not renamed") is superseded by this update. The validator-driven rename closes the legacy artifact called out in the "Negative / Risks" section below.

### D5: Audit closure

All user-facing prose under `docs/user-stories/` complies. Other vendors' product names ("Zapier
Teams plan", "Notion Teamspaces") stay as proper nouns; generic prose is normalized to "group."

---

## Alternatives Rejected

### Rename Better Auth internal types to `Group` / `GroupMember`

**Rejected per D2.** This would fork our usage of Better Auth's models from upstream documentation, types, and migration history. The cost of every future Better Auth upgrade would include a rename diff, and contributors reading Better Auth's docs would have to mentally translate every code reference. The translation boundary is cheap; the rename is permanent friction.

### Use "Team" as the canonical user-facing term

**Rejected per D1.** The schema is already shipped with `auth.groups` and the permission prefix `group:`. Reversing the convention would break every existing app config in the wild, every spec test ID, and every permission array. The user-facing surface has been "groups" from day one.

### Add `auth.teams` as a synonym for `auth.groups`

**Rejected.** Two names for one concept doubles the cognitive load for schema authors and forces validators, error messages, and admin UI to disambiguate. Single canonical term keeps the contract narrow.

### Leave the convention unwritten

**Rejected.** Every new user story authored under an ambiguous convention adds drift.

---

## Consequences

### Positive

1. **One word, one concept.** Schema authors learn "group" once and find it consistently in docs, examples, error messages, and the admin UI.
2. **Better Auth integration stays unambiguous.** "Team" surviving inside `src/infrastructure/auth/better-auth/` makes the layering visible: when you see "Team," you know you are reading code that talks to Better Auth.
3. **Future user-stories self-correct.** Authors writing new RBAC docs follow the existing convention without an editorial review.
4. **No code-surface churn.** The schema, permission resolver, and spec IDs are unchanged.

### Negative / Risks

1. ~~**Legacy spec IDs and the spec directory name retain `teams-groups`.**~~ **Resolved 2026-05-19** — the rename pass updated D4 above. The spec directory is now `specs/authentication/groups/` and user-story IDs are `US-AUTH-GROUPS-NNN`.
2. **Better Auth internal vocabulary leaks into user-facing docs by necessity.** Acceptance criteria like "POST /organization/create-team creates a new team" reference Better Auth's actual REST endpoint paths. These cannot be renamed and remain "team" in user-facing docs as proper-noun references to Better Auth's API. Mitigation: D2 makes this explicit.

### Reversal cost

Low. Reversing D1/D2 would require sweeping the docs back to "team" and revising the schema — possible but unnecessary friction. D3 (no explicit adapter class) is a deliberate choice to keep the translation implicit; adding an explicit adapter later is additive.

---

## Verification

1. `grep -rln "[Tt]eam" docs/user-stories/` finds only:
   - Better Auth proper-noun references (e.g., "Better Auth Teams under the hood", REST endpoint names like `add-team-member`).
   - Competitive-research product names (e.g., "Zapier Teams plan").
2. The file `docs/user-stories/as-developer/authentication/groups.md` exists and `teams-groups.md` does not.
3. New user-story PRs that introduce "team" in user-facing prose are caught in review and corrected to "group."
4. `src/domain/models/app/auth/` and `auth.groups` schema are unchanged.

---

## References

- [Authorization Strategy (ADR-005)](./005-authorization-strategy.md) — the broader RBAC + field-level-permissions model that groups extend.
- [Table Permission Configuration (ADR-006)](./006-table-permission-configuration.md) — defines permission arrays where `group:` prefix is consumed.
- [`src/domain/models/app/auth/index.ts:362`](../../../src/domain/models/app/auth/index.ts) — canonical `auth.groups` schema definition.
- [`src/infrastructure/auth/better-auth/schema.ts`](../../../src/infrastructure/auth/better-auth/schema.ts) — Better Auth `Team` and `TeamMember` types (reserved by D2).
- [`docs/user-stories/as-developer/authentication/groups.md`](../../user-stories/as-developer/authentication/groups.md) — primary user-facing groups documentation.
- CLAUDE.md authorization section — recapitulates the RBAC + group model for agents.

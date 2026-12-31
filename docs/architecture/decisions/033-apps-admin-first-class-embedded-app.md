# ADR 033: The Admin Console Is a First-Class Sovrium App, Embedded in the Binary

**Status**: Accepted. D5 is superseded by [ADR-045](./045-shadcn-as-the-design-system.md).
**Date**: 2026-09-06
**Decision Makers**: Founder
**Related**: [Native Admin Dashboard as a Read-Only Operational Data Console (ADR-022)](./022-admin-dashboard-operational-data-console.md) (amendment A4 is the ruling half of this decision), [The Manual Lives With the Code (ADR-035)](./035-documentation-co-located-with-code.md) (D3 places the console at `src/admin/`), [`oklch()` is a Colour Value (ADR-032)](./032-color-value-oklch.md), [Monetization — Free Self-Host, Paid Hosting & Services (ADR-020)](./020-monetization-free-selfhost-paid-hosting.md)

---

## Context

The admin console was synthesised as an `App` object per request, by TypeScript builders under
`src/application/use-cases/admin/`. Two costs followed.

**The console could not be dogfooded.** Sovrium's whole claim is that a config file becomes an
application, and the one application Sovrium ships was the one that was not a config file. So every
gap between what the schema can express and what a real console needs stayed invisible: route-param
data sources, `$param` in action URLs, option sources for select controls, caller-capability gating,
relative time windows, per-record templates over a system rows source. Each blocked a real page, and
each is now a schema feature every operator gets.

**Restyling the default was slow.** It meant editing engine modules and rebuilding, rather than
editing a config and hot-reloading it.

## Decision

**D1 — The console is an app**, at `src/admin/`: an `app.ts` and a `config/` tree, authored in
exactly the declarative surface an operator authors. It is a first-class Sovrium app in every sense
except one — it is the platform's, not the operator's.

**D2 — It is EMBEDDED in the binary and mounted by default**, not copied at `init` and not fetched.
`bun run build:admin-preset` decodes `src/admin/app.ts` into
`src/infrastructure/assets/embedded-admin-preset.generated.ts`, which `resolveAdminPresetApp`
(`src/infrastructure/assets/admin-preset.ts`) serves. The console is therefore versioned WITH the
binary, which is what makes D4 below a guarantee rather than a convention.

**D3 — It is unpluggable, not duplicable.** The `admin` key is a plain boolean: absent or
`admin: true` serves the console at the fixed base `/_admin`; `admin: false` serves it nowhere.
`SOVRIUM_ADMIN=off` removes it at the environment level. The key selects WHETHER the console is
served, never where or in how many places: someone who wants a different console builds it, since this
one is nothing but app-schema config.

Mount-relative paths are the internal convention. Every intra-app path in `src/admin/config/` is
written **mount-relative** — `/login`, never `/_admin/login` — and the mount prefixes them at request
time (`src/application/use-cases/mount/embedded-app-mount.ts`).

**D4 — The operator can neither break nor degrade it.** Only the `design` key cascades into the
console, through the keys listed in `CASCADING_DESIGN_KEYS`
(`src/domain/models/app/design/console-design-cascade.ts`), sizes included. Page structure, routes and
the admin backend are untouchable, and the platform default applies, token by token, wherever the
operator configured nothing. `componentFloorFor` replays each recipe's accessibility block after the
operator's classes, so even `design.components` with `replace: true` cannot remove the console's
keyboard affordance. A scale the operator chose for their own app is not degradation of the console.

> _The operator does not edit the admin config; they edit only their own `design`. Any other
> modification is code, and therefore a fork._

**D5 — The default design.** Superseded by [ADR-045](./045-shadcn-as-the-design-system.md): the default
is a pinned snapshot of shadcn's registry, and the console declares no `design` of its own.

**D6 — The console is a PRODUCT path.** Its `feat:` and `fix:` commits reach the public changelog and
the release notes, because it ships in the binary every user runs. `src/` covers it.

## Rationale

**Why embedding beats copying at `init`.** A copied console is a fork the moment the operator edits
it, and then D4 is a request rather than a property. Embedding also means an upgrade upgrades the
console, which is the behaviour an operator already assumes.

## Consequences

**Positive**

- Every console page is a config page, so a gap in the config surface is a bug the platform hits
  first.
- The operator's console can never drift from the operator's app: one design cascade, one renderer,
  one set of primitives.

**Negative / risks**

- **The console can be broken by a config error rather than a type error.** Mitigated by the preset
  being decoded at BUILD time (`build:admin-preset`), so an invalid console config fails the build,
  not a boot.

## Alternatives Rejected

**Keep the builders and add a config-editing UI instead.** Refused at the root: the self-hosted
product is config-code-only and the console is a read-only operational data console
([ADR-022](./022-admin-dashboard-operational-data-console.md) D1/D2). The clause in D4 is the standing
answer.

**Ship the console as a template the operator copies at `init`.** Makes D4 unenforceable — see
Rationale.

## References

- `src/admin/` — the app
- `src/application/use-cases/mount/embedded-app-mount.ts` — the mount primitive
- `src/infrastructure/assets/admin-preset.ts` and `scripts/build/generate-admin-preset.ts`
- `scripts/build/generate-default-design.ts` — `SOURCE_PATH`

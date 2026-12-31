# Automation Action: `link`

> **Feature Area**: Links - the native `type: 'link'` automation action
> **Schema**: `src/domain/models/app/automations/actions/link/`
> **E2E Specs**: `specs/automations/actions/link.spec.ts`

---

## Overview

A tracked link is most useful when something else makes it. A new product gets a launch link; a new
partner gets a referral link; a generated invoice gets a payment link. Doing that by hand does not
scale past the first few, and doing it in a `code` action means hand-rolling slug collision handling
and hoping it matches what the console does.

The `link` action makes it a first-class step, and — this is the part that earns its place — it
**returns the minted address** so the next step can use it.

---

## US-LINKS-AUTOMATION-LINK-ACTION: Mint a tracked link from a workflow and use it downstream

**As a** developer automating something that needs a measurable address,
**I want to** call a native action that creates, updates or deletes a short link and hands back its URL,
**so that** the email step after it can drop the link straight into the template, and I can tell
afterwards how many recipients clicked.

### Configuration

```yaml
automations:
  - name: announce-product
    trigger: { type: record, table: products, events: [create] }
    actions:
      - name: mint
        type: link
        operator: create
        props:
          slug: 'product-{{trigger.record.slug}}'
          destination: 'https://example.com/products/{{trigger.record.slug}}'
          title: '{{trigger.record.name}} — launch'
          tags: [launch]
          utm: { source: newsletter, medium: email, campaign: launch }

      - name: notify
        type: email
        operator: send
        props:
          to: $env.ANNOUNCE_LIST
          subject: 'New: {{trigger.record.name}}'
          body: 'Read more: {{steps.mint.result.shortUrl}}'
```

Every string prop is a template, which is the whole point — a static destination could have been a
config-declared link.

### The output contract is what makes it worth having

Each operator returns:

```json
{
  "slug": "product-atlas",
  "shortUrl": "https://example.com/l/product-atlas",
  "qrUrl": "https://example.com/l/product-atlas.svg",
  "destination": "https://example.com/products/atlas"
}
```

Without that, the action would be write-only: a workflow could mint a link and then have no way to
send it to anyone, which is the only reason it was minting one.

`shortUrl` is absolute rather than root-relative, because it is going into an email, an SMS or a PDF —
somewhere with no page to resolve a relative path against. `qrUrl` is absolute for the same reason: it
travels in the same message.

**Where the origin comes from, and why it is not a config property.** An automation step has no request
to derive an origin from, so the two values are built on `BASE_URL` when the operator has declared one
and on the origin this instance actually bound otherwise — the same precedence Better Auth already uses
for the password-reset and invitation links it emails, and the default the CLI already documents
(`BASE_URL  Public base URL (default: http://localhost:PORT)`). A per-action `origin` prop was rejected:
the public origin is a deployment fact, not a config-code one, and baking it into `app.ts` would make
the same config non-portable across the operators who each run it on their own domain. See
[DEC-103](../../decisions.md).

### It runs the same use-case as the console

The handler calls the _same_ application use-case `POST /api/admin/links` calls, rather than a parallel
write path. Two consequences follow, and both are the reason to insist on it:

- **The reservation rule is automatic.** A `create` naming a config-declared slug fails the step
  because the shared use-case refuses it — not because the handler remembered to check.
  ([DEC-084](../../decisions.md) D2.)
- **The console and a workflow cannot disagree** about what a link is, what states exist, or which
  slugs are taken.

A step that fails does so **visibly, in run history**, rather than silently no-oping. A workflow that
quietly did nothing is worse than one that failed: the operator finds out weeks later, from a campaign
report with a hole in it.

### Operators

| `operator` | Required props        | Optional props                                 | Notes                                                   |
| ---------- | --------------------- | ---------------------------------------------- | ------------------------------------------------------- |
| `create`   | `slug`, `destination` | `title`, `tags`, `notes`, `utm`                | Fails on collision rather than overwriting.             |
| `update`   | `slug`                | `destination`, `title`, `tags`, `notes`, `utm` | Sparse, exactly like the PATCH endpoint. Cannot rename. |
| `delete`   | `slug`                | —                                              | Soft delete, so the click history survives.             |

`slug` is **required on `create`**. `POST /api/admin/links`
requires one too and `CreateLinkInput.slug` is non-optional on the port, so an "omit to generate" surface
would be a promise only the automation path could keep — and a create surface only one caller has is the
first crack in the guarantee that a workflow and the console cannot disagree about what a link is.

On `update`, `title` and `notes` accept `null` as an instruction to CLEAR the field; omitting them leaves
the stored value alone. The same absence-versus-`null` rule governs each campaign parameter inside `utm`,
which is merged as a sparse patch by the shared write path rather than replacing the block.

`targets` (weighted rotation) and the lifecycle fields (`validFrom`, `validUntil`, `maxClicks`,
`expiredTo`) are supported by the shared write path but are **deliberately absent** from this action.
`targets` brings an exclusive-or with `destination`,
and the lifecycle fields are a datetime and two integers a template can only produce as
strings.

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                | Status |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-LINKS-AUTOMATION-LINK-ACTION-001        | A `create` step mints a link that resolves at `/l/{slug}` immediately                                                                    | ✅     |
| APP-LINKS-AUTOMATION-LINK-ACTION-002        | The step output carries `slug`, `shortUrl`, `qrUrl` and `destination`                                                                    | ✅     |
| APP-LINKS-AUTOMATION-LINK-ACTION-003        | `shortUrl` is an absolute address that OPENS, so an email or PDF can carry it verbatim                                                   | ✅     |
| APP-LINKS-AUTOMATION-LINK-ACTION-004        | A later step can interpolate `{{steps.<name>.result.shortUrl}}`                                                                          | ✅     |
| APP-LINKS-AUTOMATION-LINK-ACTION-005        | Templates resolve in `slug`, `destination`, `title` and the campaign parameters                                                          | ✅     |
| APP-LINKS-AUTOMATION-LINK-ACTION-006        | `create` on a config-declared slug FAILS the step visibly; it never mints a shadowing row                                                | ✅     |
| APP-LINKS-AUTOMATION-LINK-ACTION-007        | `create` on a slug already taken by a runtime link fails rather than overwriting                                                         | ✅     |
| APP-LINKS-AUTOMATION-LINK-ACTION-008        | `update` applies a sparse change and leaves omitted fields alone                                                                         | ✅     |
| APP-LINKS-AUTOMATION-LINK-ACTION-009        | `update` and `delete` on a config-declared slug fail the step                                                                            | ✅     |
| APP-LINKS-AUTOMATION-LINK-ACTION-010        | `delete` soft-deletes: `/l/{slug}` 404s and the click history survives                                                                   | ✅     |
| APP-LINKS-AUTOMATION-LINK-ACTION-011        | A failing step is visible in run history and honours `continueOnError`                                                                   | ✅     |
| APP-LINKS-AUTOMATION-LINK-ACTION-012        | A step whose resolved destination is a path that a browser resolves to another site fails, naming the `https://` form, and mints no link | ✅     |
| APP-LINKS-AUTOMATION-LINK-ACTION-REGRESSION | Record created → link minted → emailed → clicked → attributed to that campaign                                                           | ✅     |

### Notes

**The schema and its handler go together.** `registry-schema-coverage.test.ts` asserts both
directions — _"every action the published schema can declare has a registered handler"_ and its
converse — so `src/domain/models/app/automations/actions/link/` without
`src/application/use-cases/automations/action-handlers/link.ts` fails the unit suite immediately.

**Decode-time validation here is deliberately shallow.** Every string prop is a template, so a literal
slug or URL pattern would reject the very config the action exists to enable — `LINK_SLUG_PATTERN`
refuses `product-{{trigger.record.handle}}` on the braces alone. The real check therefore moves to the
RESOLVED value and is a handler obligation: a resolved slug or destination the admin boundary would
reject must fail the STEP, never be written.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/link/` —
  `props.ts` (shared prop shapes + the sparse `utm` patch), `create.ts`, `update.ts`, `delete.ts`,
  `index.ts`, each with a co-located `*.test.ts`. File layout from `actions/record/`, per-file shape
  from `actions/analytics/track.ts`
- **Registered in** `actions/index.ts` at all three sites: the hand-written `Action` TS union, the
  runtime `Schema.Union`, and `export *`
- **Handler**: `src/application/use-cases/automations/action-handlers/link.ts`
- **Shared use-cases**: `src/application/use-cases/links/` — `createLink`, `updateLink`, `deleteLink`,
  the same programs the admin mutation routes call. Never a parallel write path
- **Refusals** arrive as `LinkMutationConflictError` carrying `LINK_IS_CONFIG_DECLARED`,
  `LINK_SLUG_TAKEN` or `LINK_RESERVED_SLUG`; the handler renders the code into a step failure exactly
  as the admin route renders it into a 409

### Cross-References

- [Link mutations](../../as-business-admin/admin/links/mutations.md) — the console face of the same use-cases
- [Short links](short-links.md) — the config surface

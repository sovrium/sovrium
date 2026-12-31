# Link Mutations

> **Feature Area**: Admin - Link create, update, delete and the enable/disable overlay
> **Schema**: `src/domain/models/api/admin/links/{mutations,state}.ts`
> **E2E Specs**: `specs/admin/links/mutations.spec.ts`

---

## Overview

Minting a link from the console is what makes link tracking usable at the speed campaigns actually
move: a marketer posting to LinkedIn in five minutes cannot wait on a commit, a review and a redeploy.

That capability sits inside ADR-022 D1 because **a link is a record, not a route**. `/l/{slug}` is one
route with a database lookup — structurally identical to `/api/tables/:t/records/:id` — so creating a
row makes a URL resolve without adding, removing or redefining any route. The route table never
changes, and `app.links[]` is unreachable from every write path.

---

## US-ADMIN-LINKS-MUTATIONS: Mint, re-point and kill a link without a deploy

**As a** Sovrium operator running campaigns on a published app,
**I want to** create, edit, disable and delete short links from the console,
**so that** I can put a measurable link into the world in the time it takes to write the post, and
kill one that is being abused before I can get a deploy out.

### API

| Method   | Path                             | Success | On a config-declared slug          |
| -------- | -------------------------------- | ------- | ---------------------------------- |
| `POST`   | `/api/admin/links`               | 201     | **409**                            |
| `PATCH`  | `/api/admin/links/:slug`         | 200     | **409**                            |
| `DELETE` | `/api/admin/links/:slug`         | 200     | **409**                            |
| `POST`   | `/api/admin/links/:slug/disable` | 200     | **200** — this one works           |
| `POST`   | `/api/admin/links/:slug/enable`  | 200     | 200, or **409** if config-disabled |

### The 409 is the whole design

A database row able to shadow a config-declared link would be config mutation through a data-shaped
side door — the single path by which "a link is a record" would stop being true. So config-declared
slugs are **reserved**, and a mutation naming one is refused ([DEC-084](../../../decisions.md) D2).

**Why 409 and not 404.** The caller is an authenticated admin who can _see_ the row in the catalog. A
404 would be a lie, and would send them hunting for a missing link instead of at the config file they
need to edit. The anti-enumeration 404 of standing rule S1 answers a different question — _should this
caller know the endpoint exists?_ — and applies to non-admins, who get 404 from every one of these.

The console paints no Edit and no Delete on a `source: 'config'` row, so the 409 is a backstop rather
than the operator's first encounter with the rule. An affordance the backend will refuse is a defect.

### What a body may hold

`slug`, `destination` or `targets`, the lifecycle (`enabled`, `validFrom`, `validUntil`, `maxClicks`,
`expiredTo`), the filing (`title`, `tags`, `notes`) and the five `utm` names. Any other name answers
`400` naming it, `expiresAt` included, and nothing is written. A change may hold the link's own `slug`,
which has no effect, since a slug is never renamed.

### Enable/disable is an overlay, and it is asymmetric on purpose

The switch works on **any** link, config-declared included — it is the incident lever, and a link
leaking into a phishing campaign has to be killable at 03:00 without a redeploy. It has the shape
`system.automation_pauses` has for pausing a config-declared automation.

But the overlay may only ever be **more restrictive** than the file:

| Config           | Request | Result                                         |
| ---------------- | ------- | ---------------------------------------------- |
| enabled          | disable | 200 — the link stops resolving                 |
| enabled          | enable  | 200, `changed: false` — idempotent             |
| `enabled: false` | enable  | **409** — the console cannot overrule the file |
| `enabled: false` | disable | **409** — already off; nothing to add          |

Letting the console re-enable something config turned off would be the console overruling a reviewed
artefact. Refusing it in both directions keeps the file authoritative without making the kill switch
conditional on where the link happened to be declared.

### Three shapes worth stating

**`PATCH` is sparse, and `slug` is not patchable.** A rename would break every share of the old address
already in the world and orphan the link's click history, which is keyed on the slug. Retire and
re-mint instead. Within the fields that _are_ patchable, `null` clears and absence leaves alone —
collapsing the two would make it impossible to remove an expiry, which is exactly the edit made when a
campaign is extended.

**A state change returns the RESULTING state, not an acknowledgement.** A link enabled while still
before its `validFrom` reports `scheduled`, not `active`. Echoing the request back is how a console
ends up displaying a state the resolver disagrees with.

**`DELETE` is a soft delete.** The row keeps its click history and reappears under
`?include_archived=true` with `_admin.deletedAt` set; `/l/{slug}` then 404s. The slug becomes
re-mintable, because the unique index is partial on `deleted_at IS NULL` — without that, deleting a
link would burn its name forever.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                                                                                                                                                        | Status |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-LINKS-MUTATIONS-001          | `POST` returns 201 and the slug immediately resolves at `/l/{slug}`                                                                                                                                                                                                                                                                                                                                              | ✅     |
| ADMIN-LINKS-MUTATIONS-002          | `POST` with a config-declared slug returns **409** and creates no shadowing row                                                                                                                                                                                                                                                                                                                                  | ✅     |
| ADMIN-LINKS-MUTATIONS-003          | `POST` with a slug another runtime link already holds returns **409**                                                                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-LINKS-MUTATIONS-004          | `POST` with a reserved slug (`overview`, `series`) is refused, naming the reservation                                                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-LINKS-MUTATIONS-005          | `PATCH` applies a sparse update: omitted fields are untouched, `null` clears                                                                                                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-LINKS-MUTATIONS-006          | `PATCH` on a config-declared slug returns **409** and mutates nothing                                                                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-LINKS-MUTATIONS-007          | `PATCH` cannot rename a slug, so the click history stays attributable                                                                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-LINKS-MUTATIONS-008          | `DELETE` soft-deletes: `/l/{slug}` 404s, the row returns under `?include_archived=true`                                                                                                                                                                                                                                                                                                                          | ✅     |
| ADMIN-LINKS-MUTATIONS-009          | A soft-deleted slug can be re-minted: deleting a link does not burn its name                                                                                                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-LINKS-MUTATIONS-010          | `DELETE` on a config-declared slug returns **409**                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| ADMIN-LINKS-MUTATIONS-011          | `disable` works on a **config-declared** link: it 410s while `app.links[]` stays untouched                                                                                                                                                                                                                                                                                                                       | ✅     |
| ADMIN-LINKS-MUTATIONS-012          | Enable and disable are idempotent: a repeat call returns 200 with `changed: false`                                                                                                                                                                                                                                                                                                                               | ✅     |
| ADMIN-LINKS-MUTATIONS-013          | A config-`enabled: false` link refuses **both** enable and disable with 409                                                                                                                                                                                                                                                                                                                                      | ✅     |
| ADMIN-LINKS-MUTATIONS-014          | A state change reports the state the resolver computes, not the one requested                                                                                                                                                                                                                                                                                                                                    | ✅     |
| ADMIN-LINKS-MUTATIONS-015          | An unknown slug returns 404 from every mutation and creates no row                                                                                                                                                                                                                                                                                                                                               | ✅     |
| ADMIN-LINKS-MUTATIONS-016          | A `member` and an anonymous caller receive **404** (never 401 or 403) from every mutation                                                                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-LINKS-MUTATIONS-017          | Each successful mutation emits one audit entry with the actor, the slug, and the right severity                                                                                                                                                                                                                                                                                                                  | ✅     |
| ADMIN-LINKS-MUTATIONS-018          | A slug already held by another link is refused with `LINK_SLUG_TAKEN` and an `errors` entry naming `slug`, whose message is in the operator's console language: "This slug is already taken. Choose another one." / « Ce slug est déjà pris. Choisis-en un autre. »                                                                                                                                              | ✅     |
| ADMIN-LINKS-MUTATIONS-019          | A reserved slug is refused with `LINK_RESERVED_SLUG` and an `errors` entry naming `slug`, in the operator's console language: "This slug is reserved. Choose another one." / « Ce slug est réservé. Choisis-en un autre. »                                                                                                                                                                                       | ✅     |
| ADMIN-LINKS-MUTATIONS-020          | Minting a slug a link declared in the configuration already holds is refused with `LINK_IS_CONFIG_DECLARED` and an `errors` entry naming `slug` with the words a slug held by another link reads, in the operator's console language: "This slug is already taken. Choose another one." / « Ce slug est déjà pris. Choisis-en un autre. » Re-pointing the declared link itself keeps its 409 with no field named | ✅     |
| ADMIN-LINKS-MUTATIONS-021          | Minting a link, or re-pointing one, to a destination written as a path that a browser resolves to another site is refused, naming the `https://` form, and nothing is written                                                                                                                                                                                                                                    | ✅     |
| ADMIN-LINKS-MUTATIONS-022          | Minting or changing a link with a name the route does not know is refused with `400` naming it and nothing is written, while `validUntil`, `maxClicks` and `enabled` bound the link                                                                                                                                                                                                                              | ✅     |
| ADMIN-LINKS-MUTATIONS-REGRESSION   | Mint, resolve, re-point, kill during an incident, restore, delete: one operator's campaign lifecycle                                                                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-LINKS-MUTATIONS-REGRESSION-2 | The configs these criteria are written against decode, and the reserved slugs are refused at decode time as well as at the endpoint                                                                                                                                                                                                                                                                              | ✅     |

### Implementation References

- **Contracts**: `src/domain/models/api/admin/links/{mutations,state}.ts`
- **Route**: `src/presentation/api/admin/links-routes.ts` — the mutations sit beside the read routes
- **Audit**: five entries in `action-catalog.ts`. `emitAuditEvent` **silently drops** an action missing
  from the catalog — a warning, not a throw — so an unregistered action means no audit row and no test
  failure until the spec asserting it runs
- **Severity**: `warning` for `link.deleted` and `link.disabled` (destructive or availability-affecting),
  `info` otherwise

### Cross-References

- [Links catalog API](catalog.md) — the read side, and where `source` comes from
- [Automation link action](../../../as-developer/links/automation-link-action.md) — the same use-cases,
  reached from a workflow

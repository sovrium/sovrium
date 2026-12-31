# Design System — Field Types · User

> **Feature Area**: Design System — visual-regression coverage of user field-types
> **Schema**: `src/domain/models/app/tables/fields/field-types/user/*.ts`
> **E2E Specs**: [`specs/design-system/field-types/user/_contract.spec.ts`](../../../../../specs/design-system/field-types/user/_contract.spec.ts)
> **Decision**: [DEC-025](../../../decisions.md) — zero new schema primitives; customization via `app.design.*` only

---

## Overview

The user category contains the four field-types that store references to
authenticated users: `user` (an assignable reference — assignee, owner,
reviewer) plus the three system-managed actor stamps `created-by`,
`updated-by`, and `deleted-by`. The contract locks the canonical v1 visual
identity of each type — the avatar + name affordance and the dashed
read-only surface for system-managed stamps — against committed PNG
baselines.

## US-DESIGN-SYSTEM-FIELD-TYPES-USER: User field-types render consistently against v1

**As a** schema author,
**I want to** see user field-types render identically every time my app
deploys,
**so that** any theme-engine change, compiler tweak, or token redefinition
that breaks v1 inheritance on avatar circles, user names, or the dashed
system-stamp surface is caught before it reaches production.

### Source-of-truth acceptance criterion

> **OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts`
> (`V1_TOKEN_LAYER`) are the source of truth for the default Sovrium design
> system. User field-types render exclusively via theme-aware className strings
> on the catalog primitives (`container`, `text`, `card`) — no new schema
> primitives are introduced.**

### Configuration

Each user field-type gets its own dedicated page on the design-system
reference app. The pages are composed from `container` / `text` / `card`
primitives only; the carrier prop is always `props.className`. The full
composition lives at [`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts).

```typescript
// EXCERPT — see reference-app.ts for the full composition
const userPage = buildFieldTypePage('user', 'user', {
  testId: 'field-user',
  typeName: 'user',
  label: 'Assignee',
  tagline: 'A reference to one or more users — assignees, owners, reviewers.',
  affordance: userAffordance(),
})
```

### Acceptance Criteria

| Spec ID                                                                                          | Criterion                                                                                                                            | Status |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-DESIGN-SYSTEM-FIELD-USER-001                                                                 | User field display card renders v1-styled name, type badge, tagline, and avatar+name reference affordance in light + dark            | ✅     |
| APP-DESIGN-SYSTEM-FIELD-CREATED-BY-001                                                           | Created-by field display card renders v1-styled name, type badge, tagline, and system-managed actor stamp affordance in light + dark | ✅     |
| APP-DESIGN-SYSTEM-FIELD-UPDATED-BY-001                                                           | Updated-by field display card renders v1-styled name, type badge, tagline, and refresh-marker actor stamp affordance in light + dark | ✅     |
| APP-DESIGN-SYSTEM-FIELD-DELETED-BY-001                                                           | Deleted-by field display card renders v1-styled name, type badge, tagline, and NULL-or-actor soft-delete affordance in light + dark  | ✅     |
| APP-DESIGN-SYSTEM-FIELD-USER-REGRESSION                                                          | User can navigate to each `/field-types/user/{type}` page and see the canonical v1 rendering in both light and dark modes            | ✅     |
| Each `APP-DESIGN-SYSTEM-FIELD-<TYPE>-NNN` row corresponds to one `@spec test(…)`                 |
| in [`_contract.spec.ts`](../../../../../specs/design-system/field-types/user/_contract.spec.ts). |
| The `-REGRESSION` row corresponds to the consolidated `@regression` test that                    |
| produces the canonical PNG baselines.                                                            |

### Implementation References

- **Spec file**: [`specs/design-system/field-types/user/_contract.spec.ts`](../../../../../specs/design-system/field-types/user/_contract.spec.ts)
- **Reference app**: [`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts) (see `buildFieldTypePage`)
- **Schemas**:
  - `src/domain/models/app/tables/fields/field-types/user/user-field.ts`
  - `src/domain/models/app/tables/fields/field-types/user/created-by-field.ts`
  - `src/domain/models/app/tables/fields/field-types/user/updated-by-field.ts`
  - `src/domain/models/app/tables/fields/field-types/user/deleted-by-field.ts`
- **Decision**: [DEC-025](../../../decisions.md)

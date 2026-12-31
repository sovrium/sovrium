# Skeleton Component

> **Feature Area**: Pages - Feedback Components
> **Schema**: `src/domain/models/app/pages/components/` → `skeleton` type
> **E2E Specs**: `specs/pages/feedback/skeleton.spec.ts`

## US-PAGES-FEEDBACK-SKELETON: Skeleton Component

**As a** developer,
**I want to** add skeleton loading placeholders to a page,
**so that** users see a visual indication of content being loaded.

### Acceptance Criteria

| Spec ID                | Criterion                                                                                         | Status |
| ---------------------- | ------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-SKELETON-001 | type: skeleton renders a loading placeholder with specified dimensions                            | ✅     |
| APP-PAGES-SKELETON-002 | skeletonVariant: rectangular renders a rectangular placeholder                                    | ✅     |
| APP-PAGES-SKELETON-003 | animate: true shows a pulsing animation on the skeleton                                           | ✅     |
| APP-PAGES-SKELETON-004 | A skeleton names itself `skeleton` as shadcn/ui does, keeping the variant and animation it states | ✅     |

Reference: shadcn/ui Skeleton

The block is named on `data-slot`, beside `data-skeleton`, `data-skeleton-variant` and
`data-animate`.

### Implementation References

- **E2E Spec**: `specs/pages/feedback/skeleton.spec.ts`

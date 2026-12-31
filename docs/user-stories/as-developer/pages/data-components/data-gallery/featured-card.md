# Data Gallery — Featured First Card

> **Feature Area**: Pages - Gallery Component (featured card)
> **Schema**: `src/domain/models/app/pages/components/component-types/data/gallery/fields.ts` (`featured`)
> **E2E Specs**: `specs/pages/data-components/data-gallery/featured-card.spec.ts`

---

## Overview

A blog or shop index leads with one larger card. `featured: first` spans the first card over two columns from `md` up, cover beside text; below `md` it is an ordinary card. Grid layout only.

---

## US-PAGES-DATA-COMPONENTS-DATA-GALLERY-FEATURED-CARD: Lead a gallery with a featured card

**As a** developer,
**I want to** draw a gallery's first card larger than the others,
**so that** an index leads with its newest or most important record.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                   | Status |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------ |
| APP-GALLERY-FEATURED-001        | From `md` up the first card spans two columns and sets its cover beside its title                           | ✅     |
| APP-GALLERY-FEATURED-002        | Below `md` the featured card is an ordinary card, as wide as the others, cover above title                  | ✅     |
| APP-GALLERY-FEATURED-003        | From `md` up the featured card gives its cover about 1.25 to 1 against its text, the text centred beside it | ✅     |
| APP-GALLERY-FEATURED-REGRESSION | An essay index leads with a wide featured card on desktop and an ordinary one on a phone                    | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/gallery/fields.ts` (`featured`)
- **Island**: `src/presentation/islands/gallery/`

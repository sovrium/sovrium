# Link Organisation

> **Feature Area**: Links - Title, tags and notes
> **Schema**: `src/domain/models/app/links/index.ts`
> **E2E Specs**: `specs/links/organisation.spec.ts`

---

## Overview

Twenty links are a list. Two hundred are a problem. `title`, `tags` and `notes` are the filing system
that keeps the admin console navigable once a link population stops being something one person holds
in their head.

None of it is public: a title is a console label, and notes are for the operator who inherits the app
in eighteen months and needs to know why a link exists before deciding whether to retire it.

---

## US-LINKS-ORGANISATION: Keep a large link population navigable

**As a** developer whose app has accumulated more links than fit on a screen,
**I want to** give each link a human title, group them with tags, and leave notes on the ones whose
purpose is not obvious,
**so that** the admin console can be filtered down to one campaign, and whoever inherits the app can
tell which links still matter.

### Configuration

```yaml
links:
  - slug: q3-launch-li
    to: https://example.com/launch
    title: Q3 launch — LinkedIn
    tags: [q3-launch, social]
    notes: |
      Shared in the September announcement post. Retire once the Q4 page ships;
      the destination redirects to the evergreen pricing page after that.
```

Tags are lowercase and separator-joined, like slugs, so console filtering never has to case-fold —
`Q3-Launch` and `q3-launch` cannot become two groups holding half the links each.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                          | Status |
| --------------------------------- | -------------------------------------------------------------------------------------------------- | ------ |
| APP-LINKS-ORGANISATION-001        | A link's `title` is shown in the admin console and never rendered publicly                         | ✅     |
| APP-LINKS-ORGANISATION-002        | `notes` are shown to an operator and never appear in any public response                           | ✅     |
| APP-LINKS-ORGANISATION-003        | Tags group links in the console, and filtering by tag narrows to that group                        | ✅     |
| APP-LINKS-ORGANISATION-004        | Organisation metadata does not affect resolution: a titled and an untitled link behave identically | ✅     |
| APP-LINKS-ORGANISATION-005        | `sovrium validate` rejects an uppercase or malformed tag                                           | ✅     |
| APP-LINKS-ORGANISATION-006        | `sovrium validate` rejects an empty title and more than twenty tags                                | ✅     |
| APP-LINKS-ORGANISATION-REGRESSION | Declare a tagged campaign group, filter the console to it, confirm nothing leaks publicly          | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/links/index.ts` (`LinkSchema` — `title`, `tags`, `notes`)
- **Console catalog**: `GET /api/admin/links`

# Status Indicator

> **Note**: The status indicator is a mode of the `badge` component type, `variant: 'status'`. It is not a component type of its own.

> **Feature Area**: Pages - Display Components
> **Schema**: `src/domain/models/app/pages/components/component-types/interactive/badge.ts`
> **E2E Specs**: `specs/pages/display/status-indicator.spec.ts`

---

## Overview

The status indicator renders as a `badge` component with `variant: 'status'`. It displays a colored dot alongside a text label to communicate the current state of an entity such as a user, service, or process. An optional pulsing animation draws attention to active or live statuses.

### Component Types Covered

| Component        | Schema Type | Mode                | Purpose                                              |
| ---------------- | ----------- | ------------------- | ---------------------------------------------------- |
| Status Indicator | `badge`     | `variant: 'status'` | Colored dot with label indicating an entity's status |

---

## US-PAGES-DISPLAY-STATUS-INDICATOR: Status Indicator Display

**As a** developer,
**I want to** add a status indicator (a badge in status mode) to a page,
**so that** users can quickly identify the current state of an entity through a colored dot and label, with an optional pulsing animation for active statuses.

### Configuration

```yaml
pages:
  - name: user-profile
    path: /users/:id
    components:
      - type: badge
        variant: status
        props:
          id: user-status
          aria-label: User availability status
        status: Online
        statusColor: green
        pulse: true

      - type: badge
        variant: status
        props:
          id: service-status
        status: Maintenance
        statusColor: amber
        pulse: false
```

### Schema Fields (added to badge)

| Field         | Type                                                          | Required | Description                                                       |
| ------------- | ------------------------------------------------------------- | -------- | ----------------------------------------------------------------- |
| `variant`     | `Literal('status')`                                           | No       | Opts the badge into status-indicator rendering mode               |
| `status`      | `String`                                                      | No       | Status label text displayed next to the dot                       |
| `statusColor` | `'green' \| 'red' \| 'amber' \| 'yellow' \| 'blue' \| 'gray'` | No       | Color token for the dot (maps to design-system v1 semantic token) |
| `pulse`       | `Boolean`                                                     | No       | Enable pulsing animation on the status dot                        |

### Every badge names itself as shadcn/ui does

Reference: shadcn/ui Badge

Whatever its mode, a badge's root is named `badge` on `data-slot`. The plain
badge also states its `badgeVariant` in `data-variant` (`default` when none is
declared); the status indicator states `secondary`, the chip it is drawn on,
and keeps its dot on `data-status-dot`. The destructive badge is shadcn/ui's:
not a solid red pill but a pale tint of the destructive colour, with the text
inked in the destructive colour itself.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                        | Status |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-STATUSINDICATOR-001 | `type: 'badge'` with `variant: 'status'` renders colored dot with label                                                                                                                                                          | ✅     |
| APP-PAGES-STATUSINDICATOR-002 | `pulse: true` enables animated pulsing                                                                                                                                                                                           | ✅     |
| APP-PAGES-STATUSINDICATOR-003 | The dot is separated from the label it qualifies, and on the same line                                                                                                                                                           | ✅     |
| APP-PAGES-STATUSINDICATOR-004 | Every badge, plain, status or contrast, names itself `badge`; a plain badge names its variant, the status indicator names the `secondary` chip it is drawn on, and the destructive badge inks its text in the destructive colour | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/interactive/badge.ts`

---

## Regression Tests

| Spec ID                                  | Workflow                                                    | Status |
| ---------------------------------------- | ----------------------------------------------------------- | ------ |
| `APP-PAGES-STATUSINDICATOR-REGRESSION`   | Status indicator renders label and supports pulse           | `[x]`  |
| `APP-PAGES-STATUSINDICATOR-REGRESSION-2` | A status indicator inside a row keeps its dot off its label | `[ ]`  |

---

## Coverage Summary

| User Story                        | Title                    | Spec Count           | Status   |
| --------------------------------- | ------------------------ | -------------------- | -------- |
| US-PAGES-DISPLAY-STATUS-INDICATOR | Status Indicator Display | 4                    | Complete |
| **Total**                         |                          | **4 + 2 regression** |          |

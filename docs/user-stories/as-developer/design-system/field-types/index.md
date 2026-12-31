# Design System — Field-types catalog

> **Feature Area**: Design System — visual-regression coverage of every catalog field-type
> **Decision**: [DEC-025](../../../decisions.md)

---

## Overview

The design-system specs lock the rendered appearance of every catalog field-type (nine categories) against canonical v1 styling. The contract is: each field-type, rendered with its **default config** and **no `app.design` override**, must produce a stable PNG snapshot in both light and dark modes.

The stories live in one file per category, listed below.

## Architectural rules

Every story in this file inherits the rules from [the design-system index](../index.md) and [DEC-025](../../../decisions.md):

1. No new schema primitives.
2. No per-instance style props.
3. Theming-layer extensions (`V1_TOKEN_LAYER` / `ROLE_TOKEN_BRIDGE` / `NEUTRAL_FLOOR_LAYER`) are the only acceptable lever when a field does not inherit v1 correctly.
4. OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts` are the source of truth.

## Category coverage

| Category   | Count | Spec file                                                                                                                                     | Status |
| ---------- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| text       | 6     | [`specs/design-system/field-types/text/_contract.spec.ts`](../../../../../specs/design-system/field-types/text/_contract.spec.ts)             | ✅     |
| numeric    | 6     | [`specs/design-system/field-types/numeric/_contract.spec.ts`](../../../../../specs/design-system/field-types/numeric/_contract.spec.ts)       | ✅     |
| date-time  | 7     | [`specs/design-system/field-types/date-time/_contract.spec.ts`](../../../../../specs/design-system/field-types/date-time/_contract.spec.ts)   | ✅     |
| selection  | 4     | [`specs/design-system/field-types/selection/_contract.spec.ts`](../../../../../specs/design-system/field-types/selection/_contract.spec.ts)   | ✅     |
| user       | 4     | [`specs/design-system/field-types/user/_contract.spec.ts`](../../../../../specs/design-system/field-types/user/_contract.spec.ts)             | ✅     |
| relational | 3     | [`specs/design-system/field-types/relational/_contract.spec.ts`](../../../../../specs/design-system/field-types/relational/_contract.spec.ts) | ✅     |
| media      | 3     | [`specs/design-system/field-types/media/_contract.spec.ts`](../../../../../specs/design-system/field-types/media/_contract.spec.ts)           | ✅     |
| advanced   | 10    | [`specs/design-system/field-types/advanced/_contract.spec.ts`](../../../../../specs/design-system/field-types/advanced/_contract.spec.ts)     | ✅     |
| ai         | 7     | [`specs/design-system/field-types/ai/_contract.spec.ts`](../../../../../specs/design-system/field-types/ai/_contract.spec.ts)                 | ✅     |

## Per-category user-story files

- [relational.md](./relational.md) — `lookup`, `relationship`, `rollup`
- [media.md](./media.md) — `barcode`, `single-attachment`, `multiple-attachments`
- [text.md](./text.md) — `single-line-text`, `long-text`, `rich-text`, `email`, `url`, `phone-number`
- [numeric.md](./numeric.md) — `currency`, `decimal`, `integer`, `percentage`, `progress`, `rating`
- [date-time.md](./date-time.md) — `date`, `datetime`, `time`, `duration`, `created-at`, `updated-at`, `deleted-at`
- [selection.md](./selection.md) — `checkbox`, `single-select`, `multi-select`, `status`
- [user.md](./user.md) — `user`, `created-by`, `updated-by`, `deleted-by`
- [advanced.md](./advanced.md) — `array`, `autonumber`, `button`, `code`, `color`, `count`, `formula`, `geolocation`, `json` (`unknown` is intentionally excluded — catch-all without canonical visual identity)
- [ai.md](./ai.md) — `ai-categorize`, `ai-extract`, `ai-generate`, `ai-sentiment`, `ai-summary`, `ai-tag`, `ai-translate`

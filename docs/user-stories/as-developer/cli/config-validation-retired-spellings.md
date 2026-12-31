# Config Validation — Retired Component Spellings

> **Feature Area**: CLI - Configuration Validation
> **Schema**: `src/domain/models/app/pages/components/component-types/renamed-types.ts` (the renamed types) + `src/domain/models/app/pages/components/component-types/retired-values.ts` (the retired values) + `src/domain/models/app/pages/components/component-types/promoted-removed-keys.ts` (the keys a promotion took away)
> **E2E Specs**: `specs/cli/config-validation-retired-spellings.spec.ts`
> **Decision**: [ADR-045](../../../architecture/decisions/045-shadcn-as-the-design-system.md) (D5, D11)

---

## Overview

Component names follow shadcn/ui. A spelling shadcn/ui does not use is never an alias for the one it uses: it is refused, and the refusal names what to write instead. [Config Validation](config-validation.md) specifies what any finding of `sovrium validate` carries; this story pins the one sentence each retired spelling earns, at the place an author holding a config written for an earlier release meets it. The engine-side twin of each criterion lives in the spec file of the component that replaces the spelling.

Part of [Config Validation](config-validation.md), whose `CLI-VALIDATE-` prefix its spec ids carry.

---

## US-CLI-CONFIG-VALIDATION-RETIRED-SPELLINGS: Retired Component Spellings Refused by Name

**As a** developer,
**I want to** be told, when `sovrium validate` refuses a component spelling my config used before an upgrade, exactly what to write instead,
**so that** the migration is a rename I can make from the message alone, without reading the list of every accepted value.

### What Each Retired Spelling Says

Each refusal names the replacement in backticks, and the migration it prescribes completes: the same config, changed exactly as the message says, validates.

| Retired spelling                  | The message sends the author to |
| --------------------------------- | ------------------------------- |
| `type: divider`                   | `type: separator`               |
| `type: empty-state`               | `type: empty`                   |
| `type: list-item`                 | `type: item`                    |
| `type: split-pane`                | `type: resizable`               |
| `type: command-palette`           | `type: command`                 |
| `type: drawer` with `drawerSide`  | `type: sheet`                   |
| `type: calendar` with `dateField` | `type: event-calendar`          |
| `native` on a `select`            | `type: native-select`           |
| `searchable` on a `select`        | `type: combobox`                |
| `inputType: one-time-code`        | `type: input-otp`               |
| `layout: carousel` on a `gallery` | `type: carousel`                |
| `variant: bubble` on a `card`     | `type: bubble`                  |
| `size: md`                        | `size: default`                 |
| the `openDrawer` action           | `action: openSheet`             |

`drawer` and `calendar` have the meaning shadcn/ui gives those names — a panel rising from the bottom edge, and a month of days to pick from — so a bare `type: drawer` or `type: calendar` is the new component. What is refused is the old component's keys: a `type: drawer` still carrying a side panel's key (`drawerSide`, `drawerSize`, …) and a `type: calendar` still carrying an event view's key (`dataSource`, `dateField`, …) are refused key by key, each message naming the type the key belongs to and saying to rename the `type` and keep every key.

### Acceptance Criteria

| Spec ID                                            | Criterion                                                                                                                     | Status |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-VALIDATE-066                                   | `type: divider` is refused by name, the message sending the author to `type: separator`                                       | ✅     |
| CLI-VALIDATE-067                                   | `type: empty-state` is refused by name, the message sending the author to `type: empty`                                       | ✅     |
| CLI-VALIDATE-068                                   | `type: list-item` is refused by name, the message sending the author to `type: item`                                          | ✅     |
| CLI-VALIDATE-069                                   | `type: split-pane` is refused by name, the message sending the author to `type: resizable`                                    | ✅     |
| CLI-VALIDATE-070                                   | `type: command-palette` is refused by name, the message sending the author to `type: command`                                 | ✅     |
| CLI-VALIDATE-071                                   | A `type: drawer` carrying `drawerSide` is refused, the message sending the author to `type: sheet`                            | ✅     |
| CLI-VALIDATE-072                                   | A `type: calendar` carrying `dataSource` and `dateField` is refused, the message sending the author to `type: event-calendar` | ✅     |
| CLI-VALIDATE-073                                   | `native` on a `select` is refused by name, the message sending the author to `type: native-select`                            | ✅     |
| CLI-VALIDATE-074                                   | `searchable` on a `select` is refused by name, the message sending the author to `type: combobox`                             | ✅     |
| CLI-VALIDATE-075                                   | `inputType: one-time-code` is refused by name, the message sending the author to `type: input-otp`                            | ✅     |
| CLI-VALIDATE-076                                   | `layout: carousel` on a `gallery` is refused by name, the message sending the author to `type: carousel`                      | ✅     |
| CLI-VALIDATE-077                                   | `variant: bubble` on a `card` is refused by name, the message sending the author to `type: bubble`                            | ✅     |
| CLI-VALIDATE-078                                   | `size: md` is refused by name, the message sending the author to `size: default`                                              | ✅     |
| CLI-VALIDATE-079                                   | The retired `openDrawer` action is refused by name, the message sending the author to `action: openSheet`                     | ✅     |
| CLI-CONFIG-VALIDATION-RETIRED-SPELLINGS-REGRESSION | An author holding a config written before the shadcn names is told, for each retired spelling, what to write                  | ✅     |

### Implementation References

- **Renamed types**: `src/domain/models/app/pages/components/component-types/renamed-types.ts` — one sentence per old name, read by `retired-types.ts`, which owns the refusal.
- **Retired values**: `src/domain/models/app/pages/components/component-types/retired-values.ts` — the sentence appended to the decoder's line for `size: md`, `inputType: one-time-code`, `layout: carousel` and `variant: bubble`.
- **Keys a promotion took away**: `src/domain/models/app/pages/components/component-types/promoted-removed-keys.ts` — `native` and the type-ahead keys on a `select`.
- **The action**: `src/domain/models/app/pages/components/action-client.ts` — `openSheet`; the old name gets the union-mismatch finding plus one line naming the replacement.
- **Upgrade guide**: `src/docs/guides/upgrade-rollback.md` — one `Removed | Replace with` row per spelling.

---

## Coverage Summary

| User Story                                 | Title                                       | Spec Count | Status   |
| ------------------------------------------ | ------------------------------------------- | ---------- | -------- |
| US-CLI-CONFIG-VALIDATION-RETIRED-SPELLINGS | Retired Component Spellings Refused by Name | 14         | Complete |
| **Total**                                  |                                             | **14**     |          |

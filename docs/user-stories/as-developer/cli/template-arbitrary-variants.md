# Templates Carry No Arbitrary Variant

> **Feature Area**: CLI - Template content rule
> **Schema**: N/A (a rule on `src/templates/**`, held by a drift check)
> **E2E Specs**: `specs/cli/template-arbitrary-variants.spec.ts`

---

## Overview

A template is the first config a stranger copies. An arbitrary Tailwind VARIANT, a bracketed selector in variant position such as `[&_a]:underline` or `md:[&_[data-column=Won]]:w-24`, is keyed on markup the engine may change. The layout and part props (DEC-290) make every one of them expressible without a selector, so the templates carry none, and a drift check keeps it so. An arbitrary VALUE (`text-[13px]`) names no markup and stays allowed; an author's own app keeps both, because the rule binds what Sovrium ships, not the people who use it.

---

## US-CLI-TEMPLATE-ARBITRARY-VARIANTS: Keep arbitrary variants out of the templates

**As a** developer,
**I want to** start from templates that style components by prop and part rather than by selector,
**so that** the config I copy keeps working when Sovrium's markup changes.

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                   | Status |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-TEMPLATE-ARBITRARY-VARIANTS-001        | No class list in `src/templates/` carries an arbitrary variant                                                              | ✅     |
| CLI-TEMPLATE-ARBITRARY-VARIANTS-002        | The drift check refuses a template whose class list carries an arbitrary variant, naming the file, the line and the class   | ✅     |
| CLI-TEMPLATE-ARBITRARY-VARIANTS-003        | The drift check passes a template whose class lists carry arbitrary values but no arbitrary variant                         | ✅     |
| CLI-TEMPLATE-ARBITRARY-VARIANTS-004        | `sovrium validate` accepts an author's app whose class list carries an arbitrary variant                                    | ✅     |
| CLI-TEMPLATE-ARBITRARY-VARIANTS-REGRESSION | The templates carry no arbitrary variant, the drift check refuses one and passes arbitrary values, and an author keeps them | ✅     |

### Implementation References

- **Gate**: `scripts/drift/check-template-arbitrary-classes.ts`, registered in `scripts/quality/check-drift.ts` with `--skip-template-classes`, enforcing with no baseline

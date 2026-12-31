# RGAA Sweep

> **Feature Area**: Accessibility - engine-level RGAA 4.1 / WCAG 2.1 AA conformance of every rendered page
> **Schema**: none (rendering guarantee; no config option)
> **E2E Specs**: `specs/accessibility/rgaa-sweep.spec.ts`

---

## Overview

A public body in France, and a growing share of private ones, must publish sites that meet **RGAA 4.1**, the French accessibility standard built on **WCAG 2.1 level AA**. A Sovrium app is rendered by the engine, so whether its markup is accessible is mostly the engine's responsibility, not the app author's: the author writes a config, and the engine decides which landmarks, labels, headings, ARIA attributes and colours reach the browser. An app built from a template, with no custom markup at all, must therefore already be conformant.

This story is the automated half of that guarantee. Every page the engine renders is scanned with the axe-core rule engine restricted to the rules tagged WCAG 2 A, WCAG 2 AA and WCAG 2.1 AA, and the scan must report **zero violations**. The sweep covers every demo template `sovrium init` scaffolds (public pages, sign-in, and the signed-in app pages), a page in French and one in English, forms shown in their error state, the authentication pages, dark mode, and the operator console.

An automated scan covers only the mechanically checkable criteria (contrast, accessible names, form labels, landmark and heading structure, `lang`, ARIA validity). It never claims RGAA conformance on its own: the remaining criteria are covered by a manual, criterion-by-criterion audit.

**Competitive context**: Webflow and WordPress leave conformance to the site author and ship themes that frequently fail axe out of the box; GOV.UK Frontend and the French DSFR publish their components as audited and run axe in CI. Sovrium renders every page itself, so it can make the GOV.UK/DSFR posture the default for every app rather than a per-site project.

---

## US-ACCESSIBILITY-RGAA-SWEEP: Engine Pages Meet RGAA AA

**As a** developer publishing a Sovrium app that must meet RGAA 4.1,
**I want to** have every page the engine renders pass an automated WCAG 2.1 AA scan with zero violations,
**so that** my app is accessible by default and I only have to audit what I wrote myself, not the engine's markup.

Each template criterion boots the template on its own seed, scans its public pages and its sign-in page, signs in as the seeded administrator, and scans its main app pages. A criterion fails with the list of rule ids and the selectors they matched.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                          | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-ACCESSIBILITY-RGAA-027        | The hello-world template's home and not-found pages have no WCAG 2.1 AA violations                                 | ✅     |
| APP-ACCESSIBILITY-RGAA-028        | The crm template's sign-in, public form and signed-in pages have no WCAG 2.1 AA violations                         | ✅     |
| APP-ACCESSIBILITY-RGAA-029        | The inventory template's sign-in and signed-in pages have no WCAG 2.1 AA violations                                | ✅     |
| APP-ACCESSIBILITY-RGAA-030        | The expenses template's sign-in and signed-in pages have no WCAG 2.1 AA violations                                 | ✅     |
| APP-ACCESSIBILITY-RGAA-031        | The equipment-loans template's sign-in and signed-in pages have no WCAG 2.1 AA violations                          | ✅     |
| APP-ACCESSIBILITY-RGAA-032        | The survey template's public survey, sign-in and signed-in pages have no violations                                | ✅     |
| APP-ACCESSIBILITY-RGAA-034        | The registrations template's public registration, its two sign-in pages and its signed-in pages have no violations | ✅     |
| APP-ACCESSIBILITY-RGAA-035        | The client-intake template's public intake, sign-in and signed-in pages have no violations                         | ✅     |
| APP-ACCESSIBILITY-RGAA-036        | The hiring template's three public forms, sign-in and signed-in pages have no violations                           | ✅     |
| APP-ACCESSIBILITY-RGAA-037        | The staff-requests template's sign-in and signed-in pages have no WCAG 2.1 AA violations                           | ✅     |
| APP-ACCESSIBILITY-RGAA-038        | The automations template's sign-in, forgotten-password and signed-in pages have no WCAG 2.1 AA violations          | ✅     |
| APP-ACCESSIBILITY-RGAA-041        | The projects template's sign-in and signed-in pages have no WCAG 2.1 AA violations                                 | ✅     |
| APP-ACCESSIBILITY-RGAA-042        | The website template's public site, sign-in and signed-in admin pages have no violations                           | ✅     |
| APP-ACCESSIBILITY-RGAA-043        | The backend template's landing page has no WCAG 2.1 AA violations                                                  | ✅     |
| APP-ACCESSIBILITY-RGAA-044        | The order-management template's sign-in pages and signed-in pages have no WCAG 2.1 AA violations                   | ✅     |
| APP-ACCESSIBILITY-RGAA-049        | The invoicing template's sign-in and signed-in pages have no WCAG 2.1 AA violations                                | ✅     |
| APP-ACCESSIBILITY-RGAA-050        | The social-media template's sign-in and signed-in pages have no WCAG 2.1 AA violations                             | ✅     |
| APP-ACCESSIBILITY-RGAA-051        | The prospecting template's sign-in and signed-in pages have no WCAG 2.1 AA violations                              | ✅     |
| APP-ACCESSIBILITY-RGAA-045        | A page rendered in French and the same page in English declare their language and have no violations               | ✅     |
| APP-ACCESSIBILITY-RGAA-046        | A form and a sign-in form submitted empty, shown in their error state, have no WCAG 2.1 AA violations              | ✅     |
| APP-ACCESSIBILITY-RGAA-047        | The sign-in, magic-link and single sign-on pages have no WCAG 2.1 AA violations                                    | ✅     |
| APP-ACCESSIBILITY-RGAA-048        | Pages rendered in dark mode, public and signed-in, have no WCAG 2.1 AA violations                                  | ✅     |
| APP-ACCESSIBILITY-RGAA-026        | The operator console's sign-in, overview, table list and record pages have no WCAG 2.1 AA violations               | ✅     |
| APP-ACCESSIBILITY-RGAA-REGRESSION | Every swept surface passes the WCAG 2.1 AA scan with zero violations                                               | ✅     |

### Implementation References

- **Scanner**: `@axe-core/playwright` (dev-only), tags `wcag2a`, `wcag2aa`, `wcag21aa`; see `docs/infrastructure/testing/axe-core.md`.
- **Rendered markup**: `src/presentation/render/` (page chrome, components) and `src/presentation/islands/` (hydrated widgets); the default colours come from `src/infrastructure/css/theme/default-theme-layer.ts`.
- **No rule is disabled** to make the sweep pass. A rule switched off needs a written reason at the call site and is treated as a defect, not a fix.
- **Default token contrast**: the colour pairs the sweep cannot isolate (muted text on every surface, placeholders, input borders) are measured directly in `specs/theming/theme-token-contrast.spec.ts`.

---

## Coverage Summary

| User Story                  | Title                     | Spec Count | Status |
| --------------------------- | ------------------------- | ---------- | ------ |
| US-ACCESSIBILITY-RGAA-SWEEP | Engine Pages Meet RGAA AA | 24         | ✅     |
| **Total**                   |                           | **24**     |        |

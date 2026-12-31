# Performance Hints, DNS Prefetch & Analytics

> **Feature Area**: Pages - SEO & Metadata - Performance & Analytics
> **Schema**: `src/domain/models/app/pages/meta/index.ts`
> **E2E Specs**: `specs/pages/meta/performance-hints/resource-hints-preload-prefetch-preconnect-dns.spec.ts`, `specs/pages/meta/performance-hints/analytics-integration.spec.ts`

---

## Overview

The resource hints the engine writes for a page (a font preload, the first image fetched first, early connections to the origins it loads from), and analytics provider integration. The hints reduce perceived load times with nothing to declare; the providers enable user behaviour tracking.

---

## US-PAGES-META-PERFORMANCE-HINTS-RESOURCE-HINTS: Resource Hints (Preload, Prefetch, Preconnect, DNS Prefetch)

**As a** developer,
**I want to** have every page preload its fonts, fetch its first image first and connect early to the origins it loads from,
**so that** pages render fast without my keeping a list of hints in step with the design.

### Configuration

The engine writes these hints from what the page declares: its design's faces, its images, its scripts and its analytics providers. Nothing lists them. `meta.customElements` stays the way to add a head element of your own:

```yaml
pages:
  - id: home
    name: home
    path: /
    meta:
      title: Trailhead 40
      customElements:
        - type: link
          attrs:
            rel: preconnect
            href: https://media.trailhead.example
    components:
      - type: image
        props:
          src: /images/trailhead-front.jpg
          alt: Front of the pack
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                           | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-PRELOAD-001                    | Validation refuses `meta.preload`, saying the engine preloads what a page draws with                                | ✅     |
| APP-PAGES-PRELOAD-002                    | A page drawn with the default design preloads its one self-hosted font file, as a font fetched in CORS mode         | ✅     |
| APP-PAGES-PRELOAD-003                    | A page whose body face is served from another origin preloads no self-hosted font file                              | ✅     |
| APP-PAGES-PRELOAD-004                    | A font preload is written once per file, never twice                                                                | ✅     |
| APP-PAGES-PRELOAD-005                    | The first image of a page is fetched with high priority and not lazily, and the images after it load lazily         | ✅     |
| APP-PAGES-PRELOAD-006                    | An image the author set to load lazily keeps it, and the next image takes the page's priority                       | ✅     |
| APP-PAGES-PRELOAD-007                    | A page with no image and no outside origin carries no priority or preconnect hint                                   | ✅     |
| APP-PAGES-PRELOAD-008                    | Exactly one image per page is fetched with high priority, the first in reading order                                | ✅     |
| APP-PAGES-PRELOAD-009                    | In low-data mode a page carries no font preload, no preconnect and no fetch priority                                | ✅     |
| APP-PAGES-PRELOAD-010                    | A head element the author writes in `meta.customElements` is drawn as written, a preconnect included                | ✅     |
| APP-PAGES-DNS-001                        | Validation refuses `meta.dnsPrefetch`, saying the engine connects early to the origins a page loads from            | ✅     |
| APP-PAGES-DNS-002                        | A page loading Google Fonts connects early to both of its origins, the font files one in CORS mode                  | ✅     |
| APP-PAGES-DNS-003                        | A page whose analytics tag loads from another origin connects early to that origin                                  | ✅     |
| APP-PAGES-DNS-004                        | A page loading an external script from a CDN connects early to the CDN's origin                                     | ✅     |
| APP-PAGES-DNS-005                        | A page never connects early to its own origin                                                                       | ✅     |
| APP-PAGES-DNS-006                        | Validation refuses an analytics provider's `dnsPrefetch`, saying the engine connects early to the provider's origin | ✅     |
| APP-PAGES-DNS-007                        | Two resources from one origin give one early connection                                                             | ✅     |
| APP-PAGES-DNS-008                        | A page connects early to at most four origins, the first ones it uses                                               | ✅     |
| APP-PAGES-DNS-009                        | An analytics provider held until the visitor accepts gets no early connection before then                           | ✅     |
| APP-PAGES-DNS-010                        | A page whose design face is served from another origin connects early to that origin                                | ✅     |
| APP-PAGES-META-RESOURCE-HINTS-REGRESSION | User can complete full resource-hints workflow                                                                      | ✅     |

### Implementation References

- **Decision**: DEC-1625 in `docs/user-stories/decisions.md`
- **Head**: `src/presentation/render/page/page-head.tsx`, `src/presentation/render/page/page-head-fonts.tsx`

---

## US-PAGES-META-PERFORMANCE-HINTS-ANALYTICS-INTEGRATION: Analytics Integration

**As a** developer,
**I want to** integrate multiple analytics providers,
**so that** I can track user behavior and measure performance across different platforms.

### Configuration

```yaml
pages:
  - id: home
    name: home
    path: /
    meta:
      analytics:
        providers:
          - name: google
            enabled: true
            scripts:
              - src: https://www.googletagmanager.com/gtag/js?id=G-XXXXXXXXXX
                async: true
            initScript: "window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-XXXXXXXXXX');"
            config:
              trackingId: 'G-XXXXXXXXXX'
              anonymizeIp: true
          - name: plausible
            enabled: true
            scripts:
              - src: https://plausible.io/js/script.js
                async: true
                defer: true
            config:
              domain: 'myapp.example'
          - name: mixpanel
            scripts:
              - src: https://cdn.mxpnl.com/libs/mixpanel.min.js
                async: true
            config:
              token: 'abc123'
    components: []
```

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                    | Status |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-ANALYTICS-001                         | Supports multiple analytics providers                                                        | ✅     |
| APP-PAGES-ANALYTICS-002                         | Supports 6 analytics providers                                                               | ✅     |
| APP-PAGES-ANALYTICS-003                         | Allows enabling/disabling provider                                                           | ✅     |
| APP-PAGES-ANALYTICS-004                         | Loads provider scripts                                                                       | ✅     |
| APP-PAGES-ANALYTICS-005                         | Loads script asynchronously                                                                  | ✅     |
| APP-PAGES-ANALYTICS-006                         | Executes provider initialization code                                                        | ✅     |
| APP-PAGES-ANALYTICS-007                         | Connects early to each provider's script origin, and to none for a provider without a script | ✅     |
| APP-PAGES-ANALYTICS-008                         | Passes configuration to provider                                                             | ✅     |
| APP-PAGES-ANALYTICS-009                         | Configures Google Analytics                                                                  | ✅     |
| APP-PAGES-ANALYTICS-010                         | Configures privacy-friendly Plausible analytics                                              | ✅     |
| APP-PAGES-ANALYTICS-011                         | Supports multi-provider analytics                                                            | ✅     |
| APP-PAGES-ANALYTICS-012                         | Configures event tracking and feature flags                                                  | ✅     |
| APP-PAGES-META-ANALYTICS-INTEGRATION-REGRESSION | User can complete full analytics workflow                                                    | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/meta/index.ts` -> `analytics.ts`

---

## Regression Tests

| Spec ID                                           | Workflow                                                        | Status |
| ------------------------------------------------- | --------------------------------------------------------------- | ------ |
| `APP-PAGES-META-RESOURCE-HINTS-REGRESSION`        | The engine preloads fonts and connects early to outside origins | ✅     |
| `APP-PAGES-META-ANALYTICS-INTEGRATION-REGRESSION` | Analytics providers load and track correctly                    | ✅     |

---

## Coverage Summary

| User Story                                            | Title                                               | Spec Count | Status   |
| ----------------------------------------------------- | --------------------------------------------------- | ---------- | -------- |
| US-PAGES-META-PERFORMANCE-HINTS-RESOURCE-HINTS        | Resource Hints (Preload, Prefetch, Preconnect, DNS) | 20         | Complete |
| US-PAGES-META-PERFORMANCE-HINTS-ANALYTICS-INTEGRATION | Analytics Integration                               | 12         | Complete |
| **Total**                                             |                                                     | **32**     |          |

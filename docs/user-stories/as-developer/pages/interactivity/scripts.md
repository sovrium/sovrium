# Client-Side Scripts

> **Feature Area**: Pages - Client-Side Script Management
> **Schema**: `src/domain/models/app/pages/scripts.ts`
> **E2E Specs**: `specs/pages/interactivity/scripts/`

---

## Overview

Sovrium provides comprehensive client-side script management at two levels:

1. **App-level scripts** (`scripts:` top-level property): Global scripts loaded on all pages before page-level scripts. Used for analytics, tracking, and global configuration.
2. **Page-level scripts** (`pages[].scripts:` property): Per-page script overrides for features, external dependencies, inline code, and configuration.

### App-Level Scripts Example

```yaml
scripts:
  external:
    - src: https://cdn.example.com/analytics.js
      defer: true
      async: false
      module: false
      integrity: sha384-abc123
      crossorigin: anonymous
    - src: https://cdn.example.com/tracking.js
  inline:
    - "window.APP_ENV = 'production'"
  config:
    apiUrl: https://api.example.com
    featureFlags:
      darkMode: true
```

---

## US-PAGES-INTERACTIVITY-SCRIPTS-LOADING: Script Loading and Orchestration

**As a** developer,
**I want to** orchestrate client-side script management and load external JavaScript dependencies,
**so that** I can compose modular script schemas, control feature toggles, and include third-party libraries with proper loading behavior and security attributes.

### Configuration

```yaml
pages:
  - name: dashboard
    path: /dashboard
    scripts:
      externalScripts:
        - src: 'https://cdn.example.com/lib.js'
          async: true
        - src: 'https://js.stripe.com/v3/'
          module: true
          integrity: 'sha384-xyz789'
        - src: 'https://cdn.example.com/analytics.js'
          defer: true
          crossorigin: 'anonymous'
        - src: '/js/local-script.js'
      features:
        darkMode: true
      inlineScripts:
        - code: 'console.log("App initialized")'
          position: body-end
    components: []
```

### `external` is an alias of `externalScripts`

`scripts.external` and `scripts.externalScripts` name **one** list of external
scripts, not two independent arrays. A configuration may use either key (or
both — hand-written configs and `$ref` partials mix the two), and the rendered
page must be identical to the same configuration expressed under a single key.

The alias contract:

| Rule                 | Behaviour                                                                                                                                 |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **Deduplication**    | A `src` declared under both keys renders exactly **one** `<script>` tag — never two.                                                      |
| **Union preserved**  | Distinct `src` values from both keys all render. Aliasing must not drop the `external`-only entries.                                      |
| **Order**            | `externalScripts` entries first, then the `external` entries whose `src` has not already been seen.                                       |
| **Attribute winner** | The **first** declaration of a `src` supplies the rendered attributes, so an `externalScripts` entry beats a same-`src` `external` entry. |

A `src` present in both keys draws one `<script>` tag. A duplicated classic `<script src>` is not
cosmetic: the browser re-executes the script, so a library that registers globals or mounts a widget
would run twice.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                        | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-SCRIPTS-001                | Orchestrates client-side script management                                                                                                       | ✅     |
| APP-PAGES-SCRIPTS-002                | Enables client-side feature toggles                                                                                                              | ✅     |
| APP-PAGES-SCRIPTS-003                | Includes external JavaScript dependencies                                                                                                        | ✅     |
| APP-PAGES-SCRIPTS-004                | Injects inline JavaScript code                                                                                                                   | ✅     |
| APP-PAGES-SCRIPTS-005                | Provides client-side configuration data                                                                                                          | ✅     |
| APP-PAGES-SCRIPTS-006                | Allows pages without client-side scripts                                                                                                         | ✅     |
| APP-PAGES-SCRIPTS-007                | Supports flexible client configuration                                                                                                           | ✅     |
| APP-PAGES-SCRIPTS-008                | Enables feature-driven configuration                                                                                                             | ✅     |
| APP-PAGES-SCRIPTS-009                | Supports per-page script customization                                                                                                           | ✅     |
| APP-PAGES-SCRIPTS-010                | Composes scripts from modular schemas                                                                                                            | ✅     |
| APP-PAGES-SCRIPTS-011                | When the script that starts a page's interactive parts fails to load once, it is fetched again and the parts start without a reload              | ✅     |
| APP-PAGES-SCRIPTS-012                | When that script fails twice, the page reloads once and then starts, and never reloads again in a loop                                           | ✅     |
| APP-PAGES-SCRIPTS-013                | When that script keeps failing after the reload, no further reload happens and a short notice tells the reader the page could not finish loading | ✅     |
| APP-PAGES-SCRIPTS-014                | When that script loads normally, it is fetched once and no notice is shown                                                                       | ✅     |
| APP-PAGES-EXTERNAL-001               | Loads external JavaScript from CDN                                                                                                               | ✅     |
| APP-PAGES-EXTERNAL-002               | Loads script asynchronously (non-blocking)                                                                                                       | ✅     |
| APP-PAGES-EXTERNAL-003               | Defers script execution until DOM loaded                                                                                                         | ✅     |
| APP-PAGES-EXTERNAL-004               | Loads script with type='module'                                                                                                                  | ✅     |
| APP-PAGES-EXTERNAL-005               | Verifies subresource integrity for security                                                                                                      | ✅     |
| APP-PAGES-EXTERNAL-006               | Sets CORS policy for script loading                                                                                                              | ✅     |
| APP-PAGES-EXTERNAL-007               | Inserts script in document head                                                                                                                  | ✅     |
| APP-PAGES-EXTERNAL-008               | Inserts script at end of body                                                                                                                    | ✅     |
| APP-PAGES-EXTERNAL-009               | Inserts script at start of body                                                                                                                  | ✅     |
| APP-PAGES-EXTERNAL-010               | Loads multiple external scripts in order                                                                                                         | ✅     |
| APP-PAGES-EXTERNAL-011               | Loads local JavaScript file                                                                                                                      | ✅     |
| APP-PAGES-EXTERNAL-012               | Loads script with default settings (sync, body-end)                                                                                              | ✅     |
| APP-PAGES-EXTERNAL-013               | Treats external as an alias of externalScripts and renders a duplicated src once                                                                 | ✅     |
| APP-PAGES-SCRIPTS-LOADING-REGRESSION | Developer composes orchestration and external script workflows                                                                                   | ✅     |

### Implementation References

- E2E spec: `specs/pages/interactivity/scripts/script-loading-and-orchestration.spec.ts`
- Schema: `src/domain/models/app/pages/scripts.ts`
- Alias merge point: `src/presentation/render/page/page-scripts.ts` (`groupScriptsByPosition`), which merges `scripts.externalScripts` and `scripts.external` and keeps the first entry of each `src`

---

## US-PAGES-INTERACTIVITY-SCRIPTS-INLINE-FEATURES: Inline Scripts and Feature Flags

**As a** developer,
**I want to** define client-side feature flags and inject inline JavaScript code,
**so that** I can enable/disable UI features dynamically, provide runtime feature detection, and add custom tracking, initialization code, and configuration scripts.

### Configuration

```yaml
pages:
  - name: app
    path: /app
    scripts:
      features:
        darkMode: true
        betaFeatures: false
        analytics:
          enabled: true
          config:
            trackingId: 'GA-123456'
            anonymizeIp: true
      inlineScripts:
        - code: |
            window.dataLayer = window.dataLayer || [];
            function gtag(){dataLayer.push(arguments);}
            gtag('js', new Date());
            gtag('config', 'G-XXXXXXXXXX');
          position: head
        - code: 'console.log("Page loaded")'
          position: body-end
          async: true
        - code: 'window.APP_CONFIG = { apiUrl: "/api" }'
          position: body-start
    components: []
```

### Acceptance Criteria

| Spec ID                                      | Criterion                                                   | Status |
| -------------------------------------------- | ----------------------------------------------------------- | ------ |
| APP-PAGES-FEATURES-001                       | Enables simple feature flag                                 | ✅     |
| APP-PAGES-FEATURES-002                       | Disables feature                                            | ✅     |
| APP-PAGES-FEATURES-003                       | Provides feature with configuration data                    | ✅     |
| APP-PAGES-FEATURES-004                       | Toggles feature via enabled boolean                         | ✅     |
| APP-PAGES-FEATURES-005                       | Passes configuration to feature implementation              | ✅     |
| APP-PAGES-FEATURES-006                       | Validates camelCase naming convention                       | ✅     |
| APP-PAGES-FEATURES-007                       | Supports both simple and complex feature definitions        | ✅     |
| APP-PAGES-FEATURES-008                       | Supports flexible feature configuration                     | ✅     |
| APP-PAGES-FEATURES-009                       | Enables/disables UI features dynamically                    | ✅     |
| APP-PAGES-FEATURES-010                       | Provides runtime feature detection                          | ✅     |
| APP-PAGES-INLINE-001                         | Injects inline JavaScript code                              | ✅     |
| APP-PAGES-INLINE-002                         | Inserts code at end of body                                 | ✅     |
| APP-PAGES-INLINE-003                         | Inserts code in document head                               | ✅     |
| APP-PAGES-INLINE-004                         | Inserts code at start of body                               | ✅     |
| APP-PAGES-INLINE-005                         | Wraps code in async IIFE (async function)                   | ✅     |
| APP-PAGES-INLINE-006                         | Injects global configuration                                | ✅     |
| APP-PAGES-INLINE-007                         | Injects multiple inline scripts in order                    | ✅     |
| APP-PAGES-INLINE-008                         | Injects code with default settings (body-end, sync)         | ✅     |
| APP-PAGES-INLINE-009                         | Enables custom tracking code                                | ✅     |
| APP-PAGES-INLINE-010                         | Executes scripts in document order                          | ✅     |
| APP-PAGES-SCRIPTS-INLINE-FEATURES-REGRESSION | Developer wires inline scripts and feature flags end-to-end | ✅     |

### Implementation References

- E2E spec: `specs/pages/interactivity/scripts/inline-scripts-and-feature-flags.spec.ts`
- Schema: `src/domain/models/app/pages/scripts.ts`

---

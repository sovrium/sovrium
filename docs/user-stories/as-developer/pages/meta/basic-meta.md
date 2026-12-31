# Basic Meta Tags & Custom Head Elements

> **Feature Area**: Pages - SEO & Metadata - Basic HTML Meta
> **Schema**: `src/domain/models/app/pages/meta/index.ts`
> **E2E Specs**: `specs/pages/meta/basic-meta.spec.ts`

---

## Overview

Basic HTML meta tags (title, description, keywords, charset, viewport, canonical, robots, author, favicons, social, structured data, performance hints, analytics) and custom head elements that let developers inject arbitrary `<meta>`, `<link>`, `<script>`, and `<style>` tags into the document `<head>`.

---

## US-PAGES-META-BASIC-META: Basic Page Metadata & Custom Head Elements

**As a** developer,
**I want to** configure basic SEO metadata and inject custom head elements for pages,
**so that** search engines can properly index my content and I can include head tags not covered by standard options.

### Configuration

```yaml
pages:
  - id: home
    name: home
    path: /
    meta:
      lang: 'en-US'
      title: 'My App - Build Amazing Things'
      description: 'A powerful platform for building web applications'
      keywords: 'web development, low-code, application builder'
      canonical: 'https://example.com/'
      favicons:
        icon: '/icon.svg'
        appleTouchIcon: '/apple-touch-icon.png'
      stylesheet: '/styles/main.css'
      googleFonts: 'https://fonts.googleapis.com/css2?family=Inter&display=swap'
      openGraph:
        title: 'My App'
        description: 'Build amazing things'
        image: 'https://example.com/og.jpg'
        url: 'https://example.com/'
      twitter:
        card: 'summary_large_image'
      schema:
        '@type': WebApplication
        name: My App
      analytics:
        providers:
          - name: google
            enabled: true
            scripts:
              - src: 'https://www.googletagmanager.com/gtag/js?id=G-XXXXXXXXXX'
                async: true
      customElements:
        - type: meta
          attrs:
            name: 'theme-color'
            content: '#3b82f6'
        - type: link
          attrs:
            rel: 'preconnect'
            href: 'https://api.example.com'
        - type: script
          attrs:
            src: 'https://example.com/widget.js'
            defer: 'true'
        - type: style
          content: ':root { --primary: #3b82f6; }'
    components: []
```

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                                                                                          | Status |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-META-001                     | Validate minimal metadata configuration (lang, title, desc)                                                                                                                                                                                        | ✅     |
| APP-PAGES-META-002                     | Enforce title length constraint (60 chars max for SEO)                                                                                                                                                                                             | ✅     |
| APP-PAGES-META-003                     | Enforce description length constraint (160 chars max)                                                                                                                                                                                              | ✅     |
| APP-PAGES-META-004                     | Accept keyword string                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-META-005                     | Define canonical URL                                                                                                                                                                                                                               | ✅     |
| APP-PAGES-META-006                     | Support single and multi-favicon configurations                                                                                                                                                                                                    | ✅     |
| APP-PAGES-META-007                     | Include CSS and font resources                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-META-008                     | Enable rich social sharing (openGraph + twitter)                                                                                                                                                                                                   | ✅     |
| APP-PAGES-META-009                     | Provide search engine understanding (structured data)                                                                                                                                                                                              | ✅     |
| APP-PAGES-META-010                     | Preload the font the page draws with, with no hint declared in its meta                                                                                                                                                                            | ✅     |
| APP-PAGES-META-011                     | Enable visitor analytics                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-META-012                     | Provide comprehensive page metadata management                                                                                                                                                                                                     | ✅     |
| APP-PAGES-META-013                     | Emit absolute hreflang alternates on generic multi-language pages (host-consistent with canonical)                                                                                                                                                 | ✅     |
| APP-PAGES-META-014                     | A page with `noindex: true` and a `robots` string says `noindex` in its robots tag, added to the other directives (`robots: follow` renders `noindex, follow`), and the sitemap leaves out exactly the pages whose tag says `noindex`              | ✅     |
| APP-PAGES-META-015                     | `sovrium validate` refuses `noindex: true` beside a `robots` string that asks for indexing (`index` or `all`), naming both keys, and accepts it beside `robots: follow`                                                                            | ✅     |
| APP-PAGES-META-016                     | A `$t:` key in `meta.canonical` followed by the rest of the address (`$t:seo.base/about`) resolves to each language's own address                                                                                                                  | ✅     |
| APP-PAGES-META-017                     | A canonical `$t:` key missing in one language follows the missing-key fallback, and the literal key never reaches the page                                                                                                                         | ✅     |
| APP-PAGES-META-018                     | In an app with more than one language and `BASE_URL` set, a page whose path names no language and that declares no canonical names its own address in each language                                                                                | ✅     |
| APP-PAGES-META-019                     | `$app.origin` and the other `$app.*` references resolve in `meta.canonical` as they do in the title and description, on a collection page and a static page; a canonical that still resolves to neither a full address nor a site path is left out | ✅     |
| APP-PAGES-CUSTOM-001                   | Adds custom meta tag to head                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-CUSTOM-002                   | Adds custom link element to head                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-CUSTOM-003                   | Adds custom script to head                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-CUSTOM-004                   | Adds inline style to head                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-CUSTOM-005                   | Applies attributes to element                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-CUSTOM-006                   | Sets element inner content                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-CUSTOM-007                   | Customizes browser chrome color                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-CUSTOM-008                   | Configures mobile viewport                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-META-BASIC-META-REGRESSION   | User completes full metadata + custom-elements workflow                                                                                                                                                                                            | ✅     |
| APP-PAGES-META-BASIC-META-REGRESSION-2 | A page withheld with `noindex` says so in its robots tag whatever its `robots` string, and the sitemap agrees                                                                                                                                      | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/meta/index.ts` -> `custom-elements.ts`

---

## Regression Tests

| Spec ID                                  | Workflow                                                          | Status |
| ---------------------------------------- | ----------------------------------------------------------------- | ------ |
| `APP-PAGES-META-BASIC-META-REGRESSION`   | Developer configures comprehensive SEO metadata + custom elements | ✅     |
| `APP-PAGES-META-BASIC-META-REGRESSION-2` | A withheld page's robots tag and the sitemap agree                | ✅     |

---

## Coverage Summary

| User Story               | Title                                      | Spec Count | Status   |
| ------------------------ | ------------------------------------------ | ---------- | -------- |
| US-PAGES-META-BASIC-META | Basic Page Metadata & Custom Head Elements | 27         | Complete |
| **Total**                |                                            | **27**     |          |

# llms.txt Generation

> **Feature Area**: Pages - `llms.txt` / `llms-full.txt` auto-generation (AI discovery)
> **Schema**: `src/domain/models/app/llms/` (`app.llms`)
> **E2E Specs**: `specs/pages/llms-txt/`

---

## Overview

Sovrium auto-generates an [`llms.txt`](https://llmstxt.org) file at `/llms.txt` and a companion `/llms-full.txt` from the content-directory pages — the AI equivalent of `sitemap.xml`. `llms.txt` follows the llmstxt.org structure: an `H1` site title, a blockquote description, then `H2` sections (grouped by `contentDir.nav.groupBy`) of `- [title](url): description` bullets. `llms-full.txt` concatenates every page's markdown body for full-context ingestion.

Generation is automatic when the app has content-directory pages and `app.llms` is omitted; it can be configured (title/description overrides) or disabled (`llms.enabled: false`). The generated route wins over a same-named static file in the public directory (mirrors `/sitemap.xml`).

**Competitive context**: Mintlify, Stripe, and Anthropic publish `llms.txt`/`llms-full.txt` so AI agents can ingest docs cheaply. Sovrium derives both from the existing content directory, requiring zero hand-maintained file.

---

## US-PAGES-LLMS-TXT-GENERATION-001: Llms Txt Generation

**As a** developer running a docs site,
**I want to** have `/llms.txt` and `/llms-full.txt` auto-generated from my content-directory pages in the llmstxt.org structure,
**so that** AI agents can discover and ingest my documentation without a hand-maintained index.

### Configuration

```yaml
pages:
  - id: docs
    name: docs
    path: /docs/:slug
    contentDir:
      directory: specs/fixtures/content/docs
      slugFrom: filename
      nav:
        enabled: true
        groupBy: category
    markdown:
      layout: docs
```

**Expected `/llms.txt` structure:**

```
# My Docs

> Documentation for My Docs

## Intro

- [Getting Started](/docs/getting-started): Getting Started

## Guides

- [Setup](/docs/guides/setup): Setup
```

When a collection declares `contentDir.index` (US-PAGES-LAYOUT-MARKDOWN-PAGES-002), the
index article's bullet deep-links the collection **base path** (e.g. `- [Introduction](/docs)`)
instead of its slugged URL — agents land on the single canonical URL. Non-index entries
keep their slugged URLs.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                  | Status |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-LLMS-001                   | `/llms.txt` leads with an `H1` site title and a blockquote description                                     | ✅     |
| APP-PAGES-LLMS-002                   | `/llms.txt` groups pages into `H2` sections by `contentDir.nav.groupBy`                                    | ✅     |
| APP-PAGES-LLMS-003                   | Each page is a `- [title](url): description` bullet under its section                                      | ✅     |
| APP-PAGES-LLMS-004                   | `/llms-full.txt` concatenates each page's markdown body                                                    | ✅     |
| APP-PAGES-LLMS-009                   | `/llms.txt` deep-links an index-bearing collection's index entry at the base path                          | ✅     |
| APP-PAGES-LLMS-017                   | A collection that requires signing in is left out of `/llms.txt` and `/llms-full.txt`                      | ✅     |
| APP-PAGES-LLMS-018                   | A public collection is still listed and concatenated beside a gated one                                    | ✅     |
| APP-PAGES-LLMS-019                   | A collection restricted to a role is left out of both documents too                                        | ✅     |
| APP-PAGES-LLMS-021                   | Each `H2` section is headed by its `contentDir.nav.groupLabels` label; only an unlabelled key is humanized | ✅     |
| APP-PAGES-LLMS-GENERATION-REGRESSION | User gets a valid llmstxt.org-structured `/llms.txt` and full `/llms-full.txt`                             | ✅     |
| APP-PAGES-LLMS-ACCESS-REGRESSION     | A docs site with a gated handbook publishes only its public articles to agents                             | [ ]    |

### Only public pages reach agents (`APP-PAGES-LLMS-017` … `-019`)

`/llms.txt` and `/llms-full.txt` are served to anyone, signed in or not. They carry only what any
visitor may open.

The rule is the one the sitemap and the search index share: a page is published only when it is
anonymously readable — no `access`, or an `access` open to everyone. A collection requiring a
session (`access: authenticated`) or a role (`access: [admin]`) contributes neither a bullet to
`/llms.txt` nor a body to `/llms-full.txt`, on the root routes and on every `/{lang}/` route. Public
collections beside it are listed (`-018`).

```yaml
auth:
  strategies:
    - type: emailAndPassword
pages:
  - name: docs
    path: /docs/:slug
    contentDir:
      directory: content/docs # published to agents
  - name: handbook
    path: /handbook/:slug
    access: authenticated # left out of both documents
    contentDir:
      directory: content/handbook
```

### Implementation References

- **Generator**: `src/application/use-cases/server/static-content-generators.ts` (`generateLlmsTxtContent` and `generateLlmsFullTxtContent`, next to the sitemap/robots generators)
- **Content-dir lister**: `src/presentation/render/resolve/content-dir-lister.ts` (page enumeration + frontmatter title/description source)
- **Public-page predicate (access scoping)**: `isPublicPage` in `src/domain/models/app/pages/is-public.ts`, the one the sitemap, search and markdown twins share; applied in `pagesForLanguage`, the one entry both generators share
- **E2E Spec (access scoping)**: `specs/pages/llms-txt/llms-txt-generation.spec.ts` → `APP-PAGES-LLMS-017` … `-019`
- **Section headings (`-021`)**: a heading reads the label the article's own collection declares in `nav.groupLabels`, as the sidebar does (`resolveGroupLabel` in `src/presentation/render/resolve/content-dir-lister.ts`), so an agent and a reader see one name for one section.

---

## US-PAGES-LLMS-TXT-CONFIGURATION-001: Llms Txt Configuration

**As a** developer,
**I want to** auto-derive `llms.txt` when `app.llms` is omitted, disable it with `llms.enabled: false`, override its title/description, and have the generated route win over a same-named public file,
**so that** I control AI discovery without losing the zero-config default.

### Configuration

```yaml
llms:
  enabled: true
  title: Sovrium Docs
  description: The official Sovrium documentation
pages:
  - id: docs
    name: docs
    path: /docs/:slug
    contentDir:
      directory: specs/fixtures/content/docs
      slugFrom: filename
    markdown:
      layout: docs
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                        | Status |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-LLMS-005                      | `/llms.txt` is auto-derived when content-directory pages exist and `app.llms` is omitted                                                                         | ✅     |
| APP-PAGES-LLMS-006                      | `llms.enabled: false` disables the route (`/llms.txt` returns 404)                                                                                               | ✅     |
| APP-PAGES-LLMS-007                      | `llms.title` / `llms.description` override the auto-derived heading and blockquote                                                                               | ✅     |
| APP-PAGES-LLMS-008                      | The generated `/llms.txt` route wins over a same-named public-directory file                                                                                     | ✅     |
| APP-PAGES-LLMS-023                      | With the config-pages opt-in, `/llms.txt` also lists each public config page that declares a `meta.description`                                                  | ✅     |
| APP-PAGES-LLMS-024                      | With the config-pages opt-in, each language route lists the config pages of its own language                                                                     | ✅     |
| APP-PAGES-LLMS-025                      | With the config-pages opt-in, `/llms.txt` leaves out every config page the sitemap leaves out: `meta.noindex`, a `noindex` robots directive, or `sitemap: false` | ✅     |
| APP-PAGES-LLMS-CONFIGURATION-REGRESSION | User can derive, disable, override, and precedence-test `/llms.txt`                                                                                              | ✅     |

### Implementation References

- **Schema**: the `app.llms` block (`enabled`, `title`, `description`, `full`, `includeConfigPages`) at `src/domain/models/app/llms/index.ts` (`LlmsSchema`)
- **Route**: live `/llms.txt` + `/llms-full.txt` routes win over public-dir files (mirrors the `/sitemap.xml` precedence)

### Listing config pages (`APP-PAGES-LLMS-023`, `-024`)

A product site's own pages (what it costs, why it exists, which apps it offers) answer the questions an agent is most often asked. They are listed on request:

- **`llms.includeConfigPages: true`**, off unless set;
- a config page is listed only when it is public, has no dynamic segment besides `:lang`, and declares a `meta.description`: the description is the author's statement that the page is worth a line;
- each is a `- [meta.title](path): meta.description` bullet in a `## Pages` section after the content sections, scoped to its language like every other entry;
- `/llms-full.txt` carries articles only, and the option does not create the routes on an app with no content directory.
- a config page the sitemap leaves out is left out of `/llms.txt` too (`APP-PAGES-LLMS-025`, DEC-1353): a page with `meta.noindex: true`, a `meta.robots` directive containing `noindex`, or `sitemap: false`. Both lists read the sitemap's one eligibility rule, so they cannot disagree about which pages are meant to be found.

---

## US-PAGES-LLMS-TXT-LOCALE-SCOPING-001: Llms Txt Locale Scoping

**As a** developer running a multilingual docs site,
**I want to** have `/llms.txt` and `/llms-full.txt` serve ONE language per route — the default language at the root, each declared language code at `/{lang}/llms.txt` and `/{lang}/llms-full.txt` —
**so that** an AI agent ingests the documentation once in the language it asked for, instead of one document carrying every translation.

### The contract

1. **The root routes serve the DEFAULT language.** `/llms.txt` and `/llms-full.txt` carry `languages.default` only. In an app declaring no `languages`, the root serves every content-directory page.
2. **Every declared language code answers at `/{lang}/llms.txt` and `/{lang}/llms-full.txt`**, the default included, so an agent can build the address from a language code with no special case. A code the app does not declare 404s, exactly as an undeclared `/{lang}/docs` does.
3. **A page belongs to a locale by its declared `/{lang}/` path prefix**, resolved with the `validateLanguageSubdirectory` primitive. A page carrying no declared prefix is locale-NEUTRAL: it belongs to every locale route and to the root. That rule, not a special case, is what keeps single-language apps unchanged.
4. **A collection declared once per locale over one shared directory contributes its body once per locale route, never twice to one.** This is not a separate dedup rule — it falls out of (3), because the two changelog declarations differ precisely by their path prefix.

**Per-locale routes.** They follow the `/{lang}/` segment the router validates against `languages.supported[].code` (`extractLanguageFromPath`, `validateLanguageSubdirectory`), as `markdown-export-routes.ts` does for `/{lang}/docs/:slug.md`.

Locale scoping derives from `app.languages` and the page paths; `app.llms` has no option for it.

### Configuration

```yaml
languages:
  default: en
  supported:
    - code: en
      locale: en-US
      label: English
    - code: fr
      locale: fr-FR
      label: Français
pages:
  - id: docs-en
    name: docs-en
    path: /en/docs/:slug
    contentDir:
      directory: specs/fixtures/content/docs-i18n/en
      slugFrom: filename
      nav:
        enabled: true
        groupBy: category
    markdown:
      layout: docs
  - id: docs-fr
    name: docs-fr
    path: /fr/docs/:slug
    contentDir:
      directory: specs/fixtures/content/docs-i18n/fr
      slugFrom: filename
      nav:
        enabled: true
        groupBy: category
    markdown:
      layout: docs
```

`/llms-full.txt` then carries the `en` bodies; `/fr/llms-full.txt` carries the `fr` bodies; neither carries the other's.

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                               | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-LLMS-010                       | the root /llms-full.txt concatenates only the default language pages                                    | ✅     |
| APP-PAGES-LLMS-011                       | the root /llms-full.txt byte size equals the default-locale-only concatenation                          | ✅     |
| APP-PAGES-LLMS-012                       | the root /llms.txt lists each article once, at its default-locale URL                                   | ✅     |
| APP-PAGES-LLMS-013                       | /{lang}/llms.txt serves that language index for every declared code                                     | ✅     |
| APP-PAGES-LLMS-014                       | /{lang}/llms-full.txt serves that language bodies and excludes every other                              | ✅     |
| APP-PAGES-LLMS-015                       | a collection declared once per locale over one directory contributes its body once per locale route     | ✅     |
| APP-PAGES-LLMS-016                       | an app declaring no languages keeps the root serving every content page and registers no /{lang}/ route | ✅     |
| APP-PAGES-LLMS-020                       | a $t: key in llms.title or llms.description resolves in the language of each llms route                 | ✅     |
| APP-PAGES-LLMS-022                       | each language route heads its sections with the group labels its own collection declares                | ✅     |
| APP-PAGES-LLMS-LOCALE-SCOPING-REGRESSION | a bilingual docs site serves one locale per llms route                                                  | ✅     |

`APP-PAGES-LLMS-016` is the control: a single-language app keeps every content page at the root.

### Implementation References

- **Generators**: `generateLlmsTxtContent` / `generateLlmsFullTxtContent` in `src/application/use-cases/server/static-content-generators.ts`
- **Routes**: `setupSeoRoutes` in `src/presentation/api/pages/seo-routes.ts` — the root pair plus one registration per declared code
- **Locale primitive**: `validateLanguageSubdirectory` in `src/domain/models/app/languages/language-detection.ts`
- **Prefix precedent**: `findContentDirArticle` in `src/presentation/api/pages/markdown-export-routes.ts`
- **E2E Spec**: `specs/pages/llms-txt/llms-txt-locale-scoping.spec.ts`
- **Translated header (`-020`)**: `llms.title` and `llms.description` resolve from `languages.translations` in the language of the route they are served on — the root and `/{default}/` in the default language, `/{lang}/` in that one — the way every other `$t:` key in the config resolves.
- **Per-language section labels (`-022`)**: `groupLabels` is written localised, one per collection declaration, so each route takes the labels of the collection its articles came from.

---

## Coverage Summary

| User Story                           | Title                   | Spec Count | Status |
| ------------------------------------ | ----------------------- | ---------- | ------ |
| US-PAGES-LLMS-TXT-GENERATION-001     | Llms Txt Generation     | 9          | ✅     |
| US-PAGES-LLMS-TXT-CONFIGURATION-001  | Llms Txt Configuration  | 7          | ✅     |
| US-PAGES-LLMS-TXT-LOCALE-SCOPING-001 | Llms Txt Locale Scoping | 9          | ✅     |
| **Total**                            |                         | **25**     |        |

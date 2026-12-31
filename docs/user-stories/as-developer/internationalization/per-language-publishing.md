# Internationalization — Per-Language Publishing and Drafts

> **Feature Area**: Internationalization - In which languages a page is published, and how a translation not yet published is previewed
> **Schema**: `src/domain/models/app/pages/page-languages.ts` (a page's `languages`)
> **Environment**: `PAGES_PREVIEW_DRAFT_LANGUAGES` (an instance that serves draft languages, for preview)
> **E2E Specs**: `specs/internationalization/per-language-publishing.spec.ts`
> **Decision**: DEC-1540 point 3, its Amendment A5 (points 3 and 4) and its Amendment A6 (points 1, 3, 4 and 10); DEC-1611 Amendment A1 (a bare address is not sent to a draft); DEC-1656 (one language, unprefixed sitemap entries)
> **Sibling story**: `US-I18N-PER-LANGUAGE-COMPONENTS` (`per-language-components.md`), which changes what a published page draws per language

---

## US-I18N-PER-LANGUAGE-PUBLISHING: Publish a page in some languages, and preview the others as drafts

**As a** developer of a multilingual site,
**I want to** publish a page in English now and keep its French version as a draft until it is reviewed,
**so that** no reader or search engine ever meets a half-translated page, while the translator can still read the draft where it will appear.

### Configuration

```yaml
languages:
  default: en
  supported:
    - { code: en, locale: en-GB, label: English }
    - { code: fr, locale: fr-FR, label: Français }
pages:
  - name: about
    path: /about
    languages: [en] # French is a draft until it is listed
    meta: { title: $t:about.title }
    components:
      - { type: text, element: h1, content: $t:about.title }
```

A preview instance (the author's own running copy, a staging server, a Sovrium Cloud preview) serves the drafts:

```bash
PAGES_PREVIEW_DRAFT_LANGUAGES=true sovrium start app.yaml
```

### Behavior

1. **Every language by default.** A page with no `languages` is published in every declared language.
2. **Listed languages only.** A page that lists `languages` is published in those alone, the default language always among them.
3. **An unlisted language does not exist for readers.** At `/fr/about` the page answers 404, with the same status and body as an address that does not exist, and the French version is absent from the sitemap, from the `hreflang` links of the published versions, from the language switcher's choices on the page, from `/fr/llms.txt` and from its Markdown twin. A collection page's `languages` apply to every item page it draws. `sovrium build` writes no file for it. This holds for every shape of `path`, a path per language included: a draft's own address is in no sitemap and leads nowhere, and no redirect leads to it or from it.
4. **A published page carries nothing of a draft.** The titles and descriptions its switching data holds, the languages its client script may switch to, its `og:locale:alternate` tags and its `hreflang` links name only the languages it is published in, plus the one it is drawn in. A remembered choice or a browser language naming a draft is not followed: asked at its bare address `/about` by a browser that prefers French, the page is drawn there in the default language rather than sent to `/fr/about`, and the answer still declares `Vary: Accept-Language`. On a preview instance the bare address sends that browser to the draft.
5. **A draft is previewed on a preview instance.** With `PAGES_PREVIEW_DRAFT_LANGUAGES=true` the instance serves every draft language, each answer marked `X-Robots-Tag: noindex, nofollow`, `Cache-Control: private, no-store` and `<meta name="robots" content="noindex, nofollow">`; drafts still stay out of the sitemap, the `hreflang` links and `llms.txt`. The start prints once: "Draft languages are served (PAGES_PREVIEW_DRAFT_LANGUAGES=true): this instance is a preview, never the published site." The value is read at start.
6. **Refused at load**, by `sovrium validate` as by a start:
   - 'Page "about" lists languages, but the app declares none: add a languages block, or remove the page's languages.'
   - 'Page "about" lists "de", which is not one of the app's languages (en, fr): add it to languages.supported, or remove it from the page.'
   - 'Page "about" leaves out "en", the app's default language: a page is always published in its default language, so list en, or remove the page's languages to publish it in every language.'
   - An empty list and a language listed twice are refused by the schema.
7. **One language, one address per page.** An app whose `languages.supported` holds one language serves each page at its declared address (`/a-propos`) and at its prefixed alias (`/fr/a-propos`); with no other language to tell apart, the sitemap lists the declared address alone, once per page, with no `hreflang` alternates, so every entry is the address the page names as its canonical when that canonical is on the app's origin. An app with two languages or more keeps one entry per language, prefixed, with its alternates. The sitemap lists addresses on the app's own origin: a canonical naming another site is not copied into it.

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                                                                                                        | Status |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-I18N-PER-LANGUAGE-PUBLISHING-001        | A page not published in a language answers 404 there, as an address that does not exist, and answers in its published languages                                                                                                                  | ✅     |
| APP-I18N-PER-LANGUAGE-PUBLISHING-002        | A language a page is not published in leaves the sitemap and the `hreflang` links of its published versions, while a page with no list keeps every language                                                                                      | ✅     |
| APP-I18N-PER-LANGUAGE-PUBLISHING-003        | A collection page's languages apply to every item page it draws                                                                                                                                                                                  | ✅     |
| APP-I18N-PER-LANGUAGE-PUBLISHING-004        | A page listing languages in an app that declares none, a language the app does not declare, or a list leaving out the default language is refused at load, naming why                                                                            | ✅     |
| APP-I18N-PER-LANGUAGE-PUBLISHING-005        | An instance started to preview drafts serves a draft language marked not to be indexed or kept, still out of the sitemap, and says so once at start                                                                                              | ✅     |
| APP-I18N-PER-LANGUAGE-PUBLISHING-006        | A page with a path per language leaves its draft language's address out of the sitemap a server answers and the one `sovrium build` writes, and the build writes no file there                                                                   | ✅     |
| APP-I18N-PER-LANGUAGE-PUBLISHING-007        | A draft address answers 404 as an address that does not exist, and no redirect leads to it or from it, while a published address keeps its redirects                                                                                             | ✅     |
| APP-I18N-PER-LANGUAGE-PUBLISHING-008        | A published page carries no draft language: not in its switching data, its client's language list or its `og:locale:alternate` tags, and a remembered draft choice is not followed                                                               | ✅     |
| APP-I18N-PER-LANGUAGE-PUBLISHING-009        | A bare address the browser's language would send to a language the page is not published in keeps the reader there, drawn in the default language and still varying on `Accept-Language`, while a preview instance sends the reader to the draft | ✅     |
| APP-I18N-PER-LANGUAGE-PUBLISHING-010        | An app declaring one language lists each page in its sitemap once, at its unprefixed address, the address its canonical names, and never at its language-prefixed alias                                                                          | ✅     |
| APP-I18N-PER-LANGUAGE-PUBLISHING-REGRESSION | A site publishes its about page in English, keeps French as a draft, previews it, and meets every refusal                                                                                                                                        | ✅     |

### Unit contracts (no new spec)

- The language switcher offers on a page the languages its `hreflang` links carry, so a draft is not offered.
- `/<lang>/llms.txt` and a Markdown twin leave out a page in a language it is not published in; `sovrium build` writes no file for that language.
- `PAGES_PREVIEW_DRAFT_LANGUAGES` is read once at start: a reload keeps the value the process started with, and no request, even one answered outside the request context, reads the environment again (DEC-1540 A6 point 10).
- On a preview instance a draft address is served and its redirects work as for a published one; outside it, every redirect considers only the addresses of the languages a page is published in (A6 point 3).

### Implementation References

- **Schema**: `src/domain/models/app/pages/page-languages.ts`, the `languages` key of `src/domain/models/app/pages/page.ts`
- **Load-time checks**: beside the page schema, a validation module reading `languages.supported`
- **Routing, sitemap, alternates**: the page routes and SEO renderers under `src/presentation/`
- **E2E Spec**: `specs/internationalization/per-language-publishing.spec.ts`

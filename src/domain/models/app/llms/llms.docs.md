# Publish llms.txt

> Serve your app's documentation to AI assistants at `/llms.txt` and `/llms-full.txt`, auto-derived from your content pages, with optional overrides.

Use when the person asks: "let ChatGPT read our help pages", "publish an llms.txt", "list our pricing page for AI assistants", "stop serving llms.txt".

## Operation

No operation ships for this yet: edit the config below.

## Config

An app with a content-directory page (`contentDir`) serves both routes with nothing to configure. Declare `llms` only to change the header, list other pages, or switch the routes off:

```yaml
llms:
  title: Acme Handbook # defaults to the app's name
  description: Everything the team needs to know. # defaults to the app's description
  full: false # serve the index only, for a large corpus
  includeConfigPages: true # also list pages such as /pricing
```

<!-- sovrium:options LlmsSchema -->

## Constraints

- `/llms.txt` is a compact index: the title, a one-line description, links to pages. `/llms-full.txt` is every page's full markdown body, concatenated, with no index and no links. It follows [llms.txt](https://llmstxt.org).
- Each `##` section of the index is one `nav.groupBy` group, headed by its `nav.groupLabels` label or its key in title case.
- Without either description, the index reads `Documentation and content for <name>.` `title` and `description` may be translation keys (`$t:llms.title`), read in each route's language.
- An app with no `contentDir` page serves neither route, even with `enabled: true`. `enabled: false` switches both off.
- Only pages a signed-out visitor can open are published, as in the sitemap; a collection whose `access` needs a session or a role is left out of both routes.

## Constraints on config pages

- `includeConfigPages: true` adds your other pages to the index, in a section after the content, as `- [title](path): description` from `meta.title` and `meta.description`. `/llms-full.txt` is unchanged: a config page has no markdown body.
- A page is listed only when all three hold: the sitemap lists it (not `meta.noindex`, a `noindex` robots directive, `sitemap: false`, or a page closed to signed-out visitors); its path has no dynamic segment but `:lang` (`/pricing` and `/:lang/pricing`, not `/customers/:slug`); it declares a `meta.description`. Add one to list the page.

## Constraints on languages

- With `languages`, `/llms.txt` and `/llms-full.txt` serve `languages.default`; `/{lang}/llms.txt` and `/{lang}/llms-full.txt` serve that language.
- Every code in `languages.supported` answers, the default included. Another code answers `404`.
- A page belongs to a language by the `/{lang}/` prefix of its `path`; a page without one appears in every language and at the root.
- The `llms` block shapes the file your app serves. Sovrium's own manual ships in the binary and is read with `sovrium docs`.

## Prove it live

```bash
curl -fsS http://localhost:3000/llms.txt | head -20
```

It prints the title, the description and one link per published page.

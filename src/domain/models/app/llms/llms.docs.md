# Publish llms.txt

> Serve your app's documentation to AI assistants at `/llms.txt` and `/llms-full.txt`, auto-derived from your content pages, with optional overrides.

An app with a content-directory page (`contentDir`) serves its documentation to AI assistants as plain text, following [llms.txt](https://llmstxt.org). There is nothing to configure.

```bash
curl -fsS http://localhost:3000/llms.txt | head -20
```

| Route            | Contents                                                                     |
| ---------------- | ---------------------------------------------------------------------------- |
| `/llms.txt`      | A compact index: the site title, a one-line description, and links to pages. |
| `/llms-full.txt` | Every page's full markdown body, concatenated. No index, no links: bodies.   |

Each `##` section of the index is one `nav.groupBy` group, headed by its `nav.groupLabels` label or its key in title case. Only pages a signed-out visitor can open are published, as in the sitemap.

:::details Why a route or a page is missing

- An app with no `contentDir` page serves neither route, even with `llms.enabled: true`.
- A page outside a content directory is not indexed; see `includeConfigPages` below.
- A collection whose `access` needs a session or a role is left out of both routes.

:::

## Configuration

Declare `llms` only to switch the routes off (`enabled: false`) or to change the header.

```yaml
llms:
  title: Acme Handbook # defaults to the app's name
  description: Everything the team needs to know. # defaults to the app's description
  full: false # serve the index only, for a large corpus
```

<!-- sovrium:options LlmsSchema -->

Without either description, the index reads `Documentation and content for <name>.` `title` and `description` may be translation keys (`$t:llms.title`), read in each route's language.

## Listing your config pages

`includeConfigPages: true` adds your other pages, such as pricing, to the index, in a section after the content.

```yaml
llms:
  includeConfigPages: true
```

Each is listed as `- [title](path): description`, from its `meta.title` and `meta.description`. `/llms-full.txt` is unchanged, since a config page has no markdown body.

:::details Which config pages are listed

A page is listed only when all three hold:

- the sitemap lists it, so not `meta.noindex`, a `noindex` robots directive, `sitemap: false` or a page closed to signed-out visitors;
- its path has no dynamic segment but `:lang` (`/pricing` and `/:lang/pricing`, not `/customers/:slug`);
- it declares a `meta.description`. Add one to list the page.

:::

## One language per route

With `languages`, each address serves one language.

| Route                   | Contents                           |
| ----------------------- | ---------------------------------- |
| `/llms.txt`             | The index for `languages.default`  |
| `/llms-full.txt`        | The bodies for `languages.default` |
| `/{lang}/llms.txt`      | The index for that language        |
| `/{lang}/llms-full.txt` | The bodies for that language       |

Every code in `languages.supported` answers, the default included. Another code answers `404`. A page belongs to a language by the `/{lang}/` prefix of its `path`; a page without one appears in every language and at the root.

The `llms` block shapes the file your app serves. Sovrium's own manual ships in the binary and is read with `sovrium docs`.

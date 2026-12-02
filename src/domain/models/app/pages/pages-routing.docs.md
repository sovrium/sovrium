# Routing & Paths

> How a page path resolves: static routes, dynamic `:param` segments, record detail routes, wildcards, trailing slashes and the language segment.

A page's `path` is the URL it answers. It is matched exactly unless it holds a `:param` or `*` segment.

```yaml
pages:
  - { name: About, path: /about, components: [{ type: text, content: About us }] }
  - { name: Post, path: '/blog/:slug', components: [{ type: text, content: '$param.slug' }] }
```

| Form      | Example             | Matches                                                     |
| --------- | ------------------- | ----------------------------------------------------------- |
| Root      | `/`                 | The home page                                               |
| Static    | `/settings/billing` | That exact path                                             |
| Dynamic   | `/blog/:slug`       | One segment, captured as `slug`                             |
| Catch-all | `/docs/:rest*`      | The rest of the path, captured as `rest`; last segment only |
| Wildcard  | `/files/*`          | Anything below `/files/`, captured under no name            |

A path uses lowercase letters only: write `/users/:id`, not `/users/:userId`. A page at `/404` answers every unclaimed address. Until you declare a `/` page, Sovrium shows a placeholder there.

:::details When a path is refused or does not match

- Uppercase letters and `$` are refused. `/tasks/$id` fails: the segment marker is `:`.
- Two pages claiming one address, with or without a trailing slash, are refused by `sovrium validate`, naming both pages. `/menu` beside `/menu/:slug` is fine.
- `:param` never spans a `/`: `/blog/:slug` does not match `/blog/2026/hello`. Use `/blog/:slug*`.
- A captured value is percent-decoded: `ada%40example.com` arrives as `ada@example.com`.

:::

## Record detail routes

Pair a dynamic segment with a `single` data source to serve one record at its URL. The segment matches the column named like `param`, else the record id.

```yaml
name: my-app
tables:
  - name: tasks
    fields:
      - { name: title, type: single-line-text }
      - { name: description, type: long-text }
pages:
  - name: Task
    path: /tasks/:id
    dataSource:
      table: tasks
      mode: single
      param: id
    components:
      - { type: text, element: h1, content: '$record.title' }
      - { type: text, content: '$record.description' }
```

The record is read on the server as the visitor. A page-level `dataSource` may name a read endpoint with `system` instead. For one route per record, generated in advance, see **Collection Pages**.

:::details What a record page answers when it cannot show the record

- `404`: no matching record, a value no record could hold (`abc` for a number id, February 30th), a column she may not read, or a record she may not see. The same page in every case.
- `503`, not cached: the endpoint errors, takes over 8 seconds or cannot be reached. The page keeps its sidebar and shows a Retry link.
- A section whose own read fails shows Retry in place; the rest of the page is drawn.
- In a `system` endpoint, a placeholder (`$record.<field>`, `$param.<name>`, `:name`) may stand only in a path segment after `/api/<area>/` or in a query value. Anywhere else the config is refused, naming it.
- A filled-in value is one value. One that cannot stand as a single path segment reads nothing: the page answers `404`.

:::

## Reading the record on the page

`$record.address.city` reads a nested value, in text and props, with fallbacks: `$record.address.region|$record.address.city`. A `code` component whose whole `content` is one token prints an object as indented JSON.

```yaml
- type: container
  repeat: { record: steps, as: step } # one copy per element, drawn on the server
  children:
    - { type: text, content: '$step.name' }
    - type: badge
      content: Failed
      visibility: { item: { field: status, eq: failed } } # only in the copies that match
- type: button
  content: Edit
  visibility: { record: { field: owner, eq: $currentUser.id } } # the owner only, outside any repeat
```

`repeat` follows the record sheet's rules (see **The Record Sheet**). Write `\$record.photo` to print a token as text.

:::details When a token or gate is refused, or prints as written

- An object-valued token outside a lone `code` token prints as its literal `$record.<key>`. A missing nested key prints nothing.
- `visibility.item` outside a repeat, or inside a record sheet, is refused. `visibility.record` inside a repeat is refused.
- A `visibility.record` gate on a `contentDir` page is refused. On a page with no record, a placed template's gated component is left out.
- A visitor who is not signed in matches no `$currentUser` gate.
- `repeat` inside a component that reads rows of its own is refused.
- On a runs page, `$record.status` prints in the reader's language; `status.raw` is the engine's value, for gates.
- A final `.raw` always means the stored value. `\\$app.name` prints a backslash, then the token.

:::

## The language segment

When `languages` is set, a first path segment naming a language sets the language for `$t:` keys. Translate a slug with a path per language, written without the segment:

```yaml
name: my-app
languages:
  supported: [{ code: en }, { code: fr }]
pages:
  - name: manifesto
    path: { en: /manifesto, fr: /manifeste }
    components: [{ type: text, content: '$t:manifesto.title' }]
```

It answers at `/en/manifesto` and `/fr/manifeste`; switcher, `hreflang`, canonical and sitemap follow. The wrong language's slug redirects `301` to the right one, and dynamic segments carry over.

:::details When a language path is refused or redirected

- `sovrium validate` refuses a map naming an undeclared language, a value already carrying its language segment, or two pages on one address.
- `/en/fr/pricing` answers `404`. A path already naming its language is never prefixed.
- An unprefixed path that resolves only once prefixed answers `302` to the prefixed path. See **Languages**.

:::

## Trailing slashes

The slash-free path is canonical. A request with a trailing slash gets a `301` to it, query string kept, when that path resolves.

| Request    | Answer                             |
| ---------- | ---------------------------------- |
| `/about/`  | `301` to `/about`                  |
| `/docs//`  | `301` to `/docs`, in one hop       |
| `/` `/en/` | `200`: the root and language roots |
| `/nope/`   | `404`                              |

A page declared as `/docs/` is served at `/docs/`.

:::details Order of resolution, and what static hosting skips

- A request is answered by the first match: a public file, a redirect rule, a page path, the trailing-slash `301`, the language `302`, then 404.
- A gated page gets no slash or language redirect: `/vault/` answers `404`, so the redirect never reveals that `/vault` exists.
- `sovrium build` emits no redirects. A static host answers `/about/` as it is configured to.

:::

## Redirecting to the first object

`redirectToFirst` answers a collection path with a `302` to its first row, when the navigation already lists every object.

```yaml
name: my-app
pages:
  - name: products-index
    path: /products
    redirectToFirst:
      hrefTemplate: /products/{name} # filled from the first row
    components:
      - type: list
        dataSource:
          system:
            endpoint: /api/tables/products/records
            rowsKey: records
        listDisplay:
          itemTemplate: { title: $record.name }
          emptyMessage: No products yet
  - name: product-detail
    path: /products/:name
    components:
      - { type: text, content: Product detail }
```

The first row is the first the visitor may read. When the rows count what they hold in a `rowCount`, as a list of tables does, the first row counting more than zero is chosen, so the page opens on something rather than an empty object; when none does, the first row. With no row at all, the page renders its empty message.

:::details When `redirectToFirst` is refused

A page without a list source (a component's system data source, or a page `dataSource` in `list` mode) is refused at startup. So is an `hrefTemplate` with no `{field}` placeholder.

:::

## Related reading

- **Pages Overview**: the full page property table.
- **Collection Pages**: one route per record.
- **Data Binding**: `single` mode and `param`.
- **Redirects**: retiring a path without breaking links.
- **Languages**: configuring language codes and `$t:` keys.

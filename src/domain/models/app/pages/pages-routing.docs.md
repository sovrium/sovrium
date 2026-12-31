# Routing & Paths

> How a page path resolves: static routes, dynamic `:param` segments, wildcards, trailing slashes and the language segment.

Use when the person asks: "put the pricing page at /pricing", "give each blog post its own address", "the French page should be at /fr/manifeste", "why does /about/ redirect?".

## Operation

No operation ships for this yet: `add_page` picks the path itself. Edit `path` in the config below.

## Config

```yaml
languages:
  default: en
  supported: [{ code: en, label: English }, { code: fr, label: Français }]
pages:
  - { name: about, path: /about, components: [{ type: text, content: About us }] }
  - { name: post, path: '/blog/:slug', components: [{ type: text, content: $param.slug }] }
  - name: manifesto
    path: { en: /manifesto, fr: /manifeste } # one slug per language, without the /en or /fr segment
    components: [{ type: text, content: '$t:manifesto.title' }]
```

## Constraints

- `/` is the home page; until one is declared, Sovrium shows a placeholder there. A page at `/404` answers every unclaimed address.
- `/settings/billing` matches that exact path. `/blog/:slug` matches one segment, captured as `slug`. `/docs/:rest*` captures the rest of the path, last segment only. `/files/*` matches anything below, captured under no name.
- Paths use lowercase letters only: write `/users/:id`, not `/users/:userId`. Refused: uppercase letters and `$` (`/tasks/$id` fails; the segment marker is `:`).
- Refused by `sovrium validate`, naming both pages: two pages on one address, with or without a trailing slash. `/menu` beside `/menu/:slug` is fine.
- `:param` never spans a `/`: `/blog/:slug` does not match `/blog/2026/hello`. Use `/blog/:slug*`.
- A captured value is percent-decoded: `ada%40example.com` arrives as `ada@example.com`.
- A written-out path wins over a parameter wherever it is declared: with `/people/to-review` and `/people/:id`, a record whose id is `to-review` has no page. A `:rest*` or `*` path comes last. Two paths differing only in the parameter's name: the first declared answers.
- What answers a request, tried in this order: a public file, a redirect rule, a page path, the trailing-slash `301`, the language `302`, then `404`.

## Constraints on trailing slashes

- The slash-free path is canonical: `/about/` answers `301` to `/about`, query string kept; `/docs//` answers `301` to `/docs` in one hop.
- `/` and a language root such as `/en/` answer `200`. `/nope/` answers `404`. A page declared as `/docs/` is served at `/docs/`.
- A gated page gets no slash or language redirect: `/vault/` answers `404`, so the redirect never reveals that `/vault` exists.
- `sovrium build` emits no redirects; a static host answers `/about/` as it is configured to.

## Constraints on the language segment

- With `languages` set, a first segment naming a language sets the language for `$t:` keys. The page above answers at `/en/manifesto` and `/fr/manifeste`; the switcher, `hreflang`, canonical and sitemap follow.
- The wrong language's slug redirects `301` to the right one; dynamic segments carry over.
- An unprefixed path that resolves only once prefixed answers `302` to the prefixed path. `/en/fr/pricing` answers `404`.
- Refused by `sovrium validate`: a map naming an undeclared language, a value already carrying its language segment, two pages on one address.

## Prove it live

`curl -I /about/` answers `301` with `Location: /about`; `/fr/manifesto` answers `301` to `/fr/manifeste`.

## Related use cases

- **Record Detail Routes**: one record at `/tasks/:id`.
- **Redirect to the First Record**: `/products` opens the first product.
- **Redirects**: retire an old path without breaking links.

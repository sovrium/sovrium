# URL Redirects

> Retire a URL without breaking the links that point at it: declare redirect rules that answer old paths with a 301 before page resolution.

`redirects` answers a retired path with a redirect to where it lives now, so old links and bookmarks keep working.

```yaml
redirects:
  - from: /products/platform
    to: /
  - from: /products/partner
    to: /partner
  - from: /login
    to: /_admin/login
    status: 302 # temporary
```

An incoming query string is carried onto the target, after any query the target already has. Leave queries out of `from`.

:::details A target ending in a fragment

- `to: '/#questions'` lands on a section of the page. The fragment is written last: `/fr/old-questions?utm_source=newsletter` answers `/fr/?utm_source=newsletter#questions`.

:::

<!-- sovrium:options RedirectSchema -->

| Status | Meaning                                             | Use it when                                                    |
| ------ | --------------------------------------------------- | -------------------------------------------------------------- |
| `301`  | Moved Permanently: transfers link equity            | The URL is retired for good. This is the default and the norm. |
| `302`  | Found: temporary, may rewrite the request method    | The move is temporary and the method does not matter.          |
| `307`  | Temporary Redirect: temporary, preserves the method | A temporary move that must keep a `POST` a `POST`.             |
| `308`  | Permanent Redirect: permanent, preserves the method | A permanent move that must keep the request method.            |

## Retiring a family of URLs

A `:name` segment in `from` captures one segment, and `to` writes it back, in the path or the query string.

```yaml
redirects:
  - from: /tables/:table
    to: /records/:table
  - from: /tables/:table/access/:record
    to: /records/:table?record=:record&tab=access
  - from: /users/invitations # a literal rule wins over /users/:email
    to: /users?tab=invitations
  - from: /users/:email
    to: /users?user=:email
```

A `:name` matches exactly one segment, so `/tables/:table` matches neither `/tables` nor `/tables/contacts/export`. Captured values are re-encoded: `/users/ada%40example.com` becomes `/users?user=ada%40example.com`.

## Languages

A bare rule matches the plain path and every language-prefixed one, and the target keeps the visitor's language:

```yaml
redirects:
  - from: /pricing
    to: /plans # /fr/pricing goes to /fr/plans
```

Write the language into `from` to target one locale (`from: /fr/tarifs`). An absolute `to` (`https://…`) is used as written.

The engine already sends a bare `/docs` to the visitor's language. Never write that rule by hand.

## Precedence

A real file in the public directory comes first, then redirects, then pages, then the 404. A rule therefore hides any page at its `from`. `from` is compared with the path exactly as sent, trailing slash included.

A redirect takes one hop: its target is never matched again. To send `/a` to `/c`, write `/a → /c`, not a chain.

:::details What `sovrium validate` refuses

| Rejected shape               | Example                                                    | Why                                                                                                     |
| ---------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Duplicate `from`             | two rules for `/pricing`                                   | Each path may declare at most one rule.                                                                 |
| Self-redirect                | `{ from: '/a', to: '/a' }`                                 | A rule pointing at its own `from` loops forever.                                                        |
| Cycle                        | `/a → /b` with `/b → /a`                                   | The browser follows each rule in turn and never arrives.                                                |
| Double locale prefix         | `{ from: '/docs', to: '/en/docs' }`                        | `from` also matches the live `/en/docs`, which would be sent to `/en/en/docs`, a 404.                   |
| Opt-out self-loop            | `{ from: '/docs', to: '/en/docs', localizeTarget: false }` | `from` still matches `/en/docs`, which would be sent back to itself forever.                            |
| Trailing-slash self-redirect | `{ from: '/x', to: '/x/' }`                                | `/x/` is normalised back to `/x`, which re-enters this rule.                                            |
| Language root slash          | `{ from: '/en', to: '/en/' }`                              | The engine already redirects `/en` to `/en/`.                                                           |
| Protocol-relative target     | `{ from: '/x', to: '//example.com' }`                      | It would leave the site unseen in review. Write `https://example.com`.                                  |
| Unknown `:name` in `to`      | `{ from: '/a', to: '/b/:id' }`                             | `:id` is never captured, so every visitor would land on the same 404. Capture it in `from`, or drop it. |

`{ from: '/x/', to: '/x' }` is valid. `localizeTarget: false` is meant for a target outside the language tree, such as `{ from: '/login', to: '/_admin/login', localizeTarget: false }`.

A fragment changes nothing: `//example.com/#top` and `/\example.com/#top` are refused like their bare forms, while `/#//example.com` stays on your site.

:::

:::details When a redirect hides a live article

Validation checks `from` against static page paths only. A rule for `/blog/my-post` silently hides that article on a `/blog/:slug` page. Check retired slugs against the content you still serve.

:::

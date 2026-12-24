# URL Redirects

> Retire a URL without breaking the links that point at it: declare redirect rules that answer old paths with a 301 before page resolution.

Use when the person asks: "the old pricing address must still work", "send /login to the new sign-in page", "we renamed a page, keep old links alive", "redirect the old blog post".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
redirects:
  - from: /products/platform
    to: /
  - from: /pricing
    to: /plans # /fr/pricing goes to /fr/plans
  - from: /login
    to: /_admin/login
    status: 302 # temporary
    localizeTarget: false # a target outside the language tree
```

<!-- sovrium:options RedirectSchema -->

## Constraints

- `status`: `301` (the default: moved for good, passes link equity), `302` (temporary, may rewrite the method), `307` (temporary, keeps a `POST` a `POST`), `308` (permanent, keeps the method).
- An incoming query string is carried onto the target, after any query the target already has. Leave queries out of `from`.
- `to: '/#questions'` lands on a section of a page. The fragment is written last: `/fr/old-questions?utm_source=newsletter` answers `/fr/?utm_source=newsletter#questions`.
- A bare rule matches the plain path and every language-prefixed one, and the target keeps the visitor's language. Write the language into `from` (`/fr/tarifs`) to target one locale. An absolute `to` (`https://…`) is used as written.
- The engine already sends a bare `/docs` to the visitor's language: never write that rule by hand.
- Order of answers: a real file in the public directory, then redirects, then pages, then the 404. A rule hides any page at its `from`. `from` is compared with the path exactly as sent, trailing slash included.
- One hop only: a target is never matched again. To send `/a` to `/c`, write `/a → /c`, not a chain.
- Validation checks `from` against static page paths only: a rule for `/blog/my-post` silently hides that article on a `/blog/:slug` page. Check retired slugs against the content you still serve.
- To retire a family of URLs with `:name` captures, see **Redirecting a Family of URLs**.

## Constraints at validation

`sovrium validate` refuses, naming the rule:

- a duplicate `from`: each path declares at most one rule;
- a self-redirect (`{ from: '/a', to: '/a' }`) or a cycle (`/a → /b` with `/b → /a`);
- a double locale prefix, `{ from: '/docs', to: '/en/docs' }`: `from` also matches the live `/en/docs`, sent to `/en/en/docs`; with `localizeTarget: false` it loops back to itself;
- a trailing-slash self-redirect, `{ from: '/x', to: '/x/' }` (`/x/` is normalised back to `/x`); `{ from: '/x/', to: '/x' }` is valid;
- a language root slash, `{ from: '/en', to: '/en/' }`: the engine already does it;
- a protocol-relative target, `//example.com`: write `https://example.com`. A fragment changes nothing: `//example.com/#top` and `/\example.com/#top` are refused, while `/#//example.com` stays on your site.

## Prove it live

`curl -sI http://localhost:3000/products/platform` answers `301` with `Location: /`.

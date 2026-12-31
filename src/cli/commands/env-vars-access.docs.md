# Environment Variables: Framing, Public Dev and Draft Languages

> Let your own sites show the app or its forms in a frame, say that a dev instance is public on purpose, and review draft languages before publishing.

Use when the person asks: "show the booking form on my WordPress site", "embed the app in our intranet", "let the translator review the German pages before they go live", "this test instance is public on purpose".

## Operation

No operation ships for this yet: edit the config below. The config is the environment: `.env` beside the app or the host's environment, read once at start, so a change needs a restart. Unset, nothing changes.

## Config

```bash
SOVRIUM_FORM_EMBED_ORIGINS=https://www.riverside.example
PAGES_PREVIEW_DRAFT_LANGUAGES=true   # staging only
```

## Variables

- `SOVRIUM_FRAME_ANCESTORS` (unset: no other site may frame the app): space-separated origins allowed to show the app in a frame, such as `https://editor.example.com`. Each is `https://host` or `https://host:port`, or `http://localhost` / `http://127.0.0.1` with an optional port.
- `SOVRIUM_FORM_EMBED_ORIGINS` (unset: no site may frame a form): space-separated origins allowed to open a form declaring `embed.enabled` from `/forms/embed.js`, in the grammar of `SOVRIUM_FRAME_ANCESTORS`. Only those forms' pages are relaxed; every other address keeps refusing to be framed.
- `SOVRIUM_DEV_PUBLIC` (unset: dev mode on a public address is announced): `on`, `true`, `1` or `yes` says a dev-mode instance is public on purpose: no startup warning, and search engines are asked not to index it. Ignored unless `SOVRIUM_DEV_MODE` is on.
- `PAGES_PREVIEW_DRAFT_LANGUAGES` (unset: draft languages are served to nobody): `true` serves every draft language of every page, for review before publishing. Set it on your own copy or a staging instance, never on the published site.

## Constraints

- A frame or embed origin with a path, a wildcard host, `*`, a keyword such as `'self'`, an `http://` origin other than localhost, or nothing stops the start, for instance `SOVRIUM_FRAME_ANCESTORS: "https://editor.example.com/app" is not an origin (no path allowed)`.
- `SOVRIUM_DEV_PUBLIC` sends `X-Robots-Tag: noindex`, a `noindex` robots meta and a `/robots.txt` disallowing everything.
- A page listing `languages` is published in those alone; other declared languages are drafts that answer `404` (see **Pages Overview**).
- `PAGES_PREVIEW_DRAFT_LANGUAGES=true` serves drafts with `X-Robots-Tag: noindex, nofollow`, `Cache-Control: private, no-store` and a `noindex, nofollow` robots meta, never from the page cache, and leaves them out of the sitemap, the `hreflang` links and `llms.txt`.
- It prints once: `Draft languages are served (PAGES_PREVIEW_DRAFT_LANGUAGES=true): this instance is a preview, never the published site.` A config reload keeps the value the process started with.
- A staging instance behind a secret token: **Env Vars: Private Preview**. A front-end on another origin and a retired hostname: **Env Vars: Other Origins**.

## Prove it live

With `SOVRIUM_FORM_EMBED_ORIGINS` set, the listed site shows the form from `/forms/embed.js`; any other site's frame stays blank. With `PAGES_PREVIEW_DRAFT_LANGUAGES=true`, a draft language's page answers instead of `404`, carrying `X-Robots-Tag: noindex, nofollow`.

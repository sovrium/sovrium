# Design System Share Link

> Mint an unlisted, revocable address that lets a designer or a client read the design system without an account, and what it publishes.

Use when the person asks: "send our brand guidelines to the designer", "share the style guide with a client who has no login", "stop that shared link from working", "what does the share link show".

## Operation

No operation ships for this yet: an administrator mints the link from **Share link** on `/_admin/design-system`, or over HTTP:

```bash
curl -X POST -H 'Cookie: <admin session>' http://localhost:3000/api/admin/design-system/shares
```

## Constraints on the link

- Mint, `POST /api/admin/design-system/shares`: `201` with the id, the creation time, the token and the URL, `/s/design-system/{token}`.
- List, `GET /api/admin/design-system/shares`: `{ items, total }`, live shares with metadata only (id and creation time).
- Revoke, `DELETE /api/admin/design-system/shares/{id}`: `200` once; `404` for an unknown or already-revoked id.
- Read, `GET /s/design-system/{token}`, and download, `GET /s/design-system/{token}.zip`: anonymous, no login, no cookie, no account. The zip is the bundle an admin downloads, without your pages, and it dies with the link.
- The token is shown once, in the mint response, and stored only as a digest. Lost it: revoke the link and mint another.
- A revoked link answers the same `404` as an unknown one, at once.
- The reader page is one self-contained document with nothing to fill in or upload.
- Mint and revoke are both logged, a mint at `warning` severity, and neither records the token.
- Each download of the zip, read of the manifest or read of the stylesheet from the console is logged as a design read naming you.

## Constraints on what it publishes

Treat minting as publishing: anyone holding the URL reads the whole design system.

- Your principles, logo and its clear-space, size and misuse rules.
- Your voice, pronoun, preferences, avoidances and tone per moment.
- Every colour token with its value, usage and pairing; the type scale and the spacing, radius, breakpoint, font and duration tokens.
- Your imagery rules and icon set, and the guidance for each of your components.
- As a download, the token files, stylesheets and component kit, which a reader keeps after you revoke.
- Never your pages, even with `?pages=true`; never an environment-variable value or record data.

## Prove it live

Open the minted URL in a private window: it shows the charter. After `DELETE /api/admin/design-system/shares/{id}`, the same URL answers `404`.

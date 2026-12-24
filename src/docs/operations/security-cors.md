# Cross-Origin Front-Ends

> Let a front-end hosted on another origin call the API with the person's session, and the size limit every API request body has.

Use when the person asks: "my website on another domain needs to read the records", "the browser says CORS error", "sign in from my own front-end", "the upload says 413 Payload Too Large".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart. The variable's grammar: **Environment Variables: Other Origins and Retired Hosts**.

## Config

```bash
SOVRIUM_CORS_ORIGINS=https://www.example.com,https://app.example.com
```

## Constraints

- By default the API sends no CORS header, so no other site can read its answers.
- Each listed origin can call `/api/tables/*`, `/api/buckets/*` and `/api/auth/*` with credentials, and passes the CSRF check.
- The session cookie becomes `SameSite=None; Secure` so the front-end receives it with `credentials: 'include'`. The session mark (**Sessions**) takes `SameSite=None` too. With no list it is `SameSite=Strict`, and the session cookie `SameSite=Lax`.
- The operator API (`/api/admin/*`) never answers another origin.
- A listed origin gets `Access-Control-Allow-Origin` with its own origin, never `*`, plus `Access-Control-Allow-Credentials: true` and `Vary: Origin`.
- Preflights are answered for `GET`, `POST`, `PUT`, `PATCH` and `DELETE` with the `Content-Type` and `X-Api-Key` headers, cached ten minutes.
- The trusted origins are `BASE_URL` and this list. Never a wildcard. A SAML provider's entryPoint origin is trusted only for its answer to its own ACS URL.

## Constraints on request size

- Every API route refuses a body over `API_BODY_LIMIT_BYTES` (1 MB by default) with `413 Payload Too Large`, before reading it.
- Routes that take a file accept up to the largest upload allowed; see **File Lifecycle & Quotas**.

## Prove it live

A preflight `OPTIONS` from `https://www.example.com` answers `Access-Control-Allow-Origin: https://www.example.com`; one from an unlisted origin gets no CORS header.

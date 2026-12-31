# Session Security

> What keeps a session cookie to the browser that opened it, and what decides its `Secure` flag.

Use when the person asks: "can someone steal a login cookie?", "login does not stick on localhost", "why am I signed out behind my proxy?".

## Operation

No operation ships for this yet: set the environment below.

## Config

```bash
BASE_URL=https://app.atelier-marceau.example # the app's address; a loopback one drops Secure
TRUSTED_PROXY_HOPS=1 # behind one proxy: the session is also kept to its address
```

A session works only from the browser that opened it, so a copied cookie is refused. A browser or system update keeps you signed in. Behind a proxy declared with `TRUSTED_PROXY_HOPS`, the session is also kept to its address (an IPv4 address exactly, an IPv6 address by its /64).

## Constraints

- The cookie is `Secure` unless the app is bound to loopback. `NODE_ENV=production` changes nothing here.
- The app reads its address from `BASE_URL`, then `SOVRIUM_BIND_HOST`. A loopback address drops `Secure` and origin checks, so `http://localhost` works in development.
- `0.0.0.0` and `::` are not loopback: the cookie stays `Secure`.
- A refused session sends the reader to sign in with the cookies expired. The message is the `auth.sessionEnded` word, renamed under `sovrium.auth.sessionEnded`.
- A second cookie, `sovrium-session-mark` (`__Host-sovrium-session-mark` when `Secure`), lets a page notice a sign-in or sign-out in another tab. It names nobody, is no credential, and is strictly necessary: it needs no consent.

## Prove it live

Copy the session cookie into another browser: its `GET /api/auth/get-session` answers a null body.

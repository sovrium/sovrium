# Security Headers

> The security headers every response carries, error pages included, and how to let your own dashboard show the app in a frame.

Use when the person asks: "embed my app in our intranet dashboard", "the security scanner asks about HSTS and CSP", "why won't my app load in an iframe?", "which headers does Sovrium send?".

## Operation

No operation ships for this: set the variable below in a `.env` beside the config, or in the host's environment, then restart.

## Config

```bash
SOVRIUM_FRAME_ANCESTORS=https://dashboard.example.com   # sites allowed to frame the app
```

## The headers

- `Strict-Transport-Security`: `max-age=31536000; includeSubDomains`, a one-year HSTS covering subdomains. Sent over plain HTTP too, where browsers ignore it.
- `Content-Security-Policy`: **enforced**, structural directives only: `frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'`. It has no `script-src` or `style-src`, so it does not restrict inline scripts and styles.
- `X-Frame-Options`: `DENY`, the legacy twin of `frame-ancestors 'none'`.
- `X-Content-Type-Options`: `nosniff`, disabling MIME sniffing.
- `Referrer-Policy`: `strict-origin-when-cross-origin`; `no-referrer` on a form page opened from a resume or edit link.
- `Cross-Origin-Opener-Policy` and `Cross-Origin-Resource-Policy`: `same-origin`.
- `Permissions-Policy`: denies camera, microphone, geolocation, payment, USB, accelerometer, gyroscope and magnetometer.
- `Origin-Agent-Cluster`: `?1`, requesting origin-keyed agent clustering.
- `X-DNS-Prefetch-Control`: `off`. `X-Download-Options`: `noopen`. `X-Permitted-Cross-Domain-Policies`: `none`.
- `X-XSS-Protection`: `0`, disabling the legacy auditor that CSP supersedes.
- `X-Powered-By`: **removed**, so the framework fingerprint is stripped.

## Constraints on framing

- By default no site may show the app in a frame.
- With `SOVRIUM_FRAME_ANCESTORS`, responses answer `frame-ancestors <the list>` and drop `X-Frame-Options`. A malformed value stops the start.
- A path an `iframe` of the app's own pages names (`src: /embeds/booking`) answers `frame-ancestors 'self'`, plus your list when set.
- Signed bucket downloads answer a stricter `default-src 'none'`, whatever the list says.
- To keep a staging instance private, see **Environment Variables: Private Preview**.

## Prove it live

`curl -I https://crm.example.com/` lists `Strict-Transport-Security`, `Content-Security-Policy` and `X-Frame-Options: DENY`, and no `X-Powered-By`.

# Per-app security baseline — pre-deploy checklist

> This checklist is **deploy-mechanism-agnostic**: the security, data-handling, legal, and monitoring requirements are durable; the ingress/secrets items reference "the active ingress" / "the deploy platform" rather than a specific tool.

Every customer-facing Sovrium app must complete this checklist BEFORE its public DNS record is created. The baseline is non-negotiable for customer-facing apps and recommended for internal-only apps too.

---

## A. Infrastructure isolation (one-time per app)

Written for any host.

- [ ] A separate project / account boundary for this app (for example a separate cloud project or account, apart from the isolated backups and from other apps)
- [ ] Its own database (for example a managed PostgreSQL instance in that project, smallest tier)
- [ ] Its own object storage bucket for app-uploaded files (versioning enabled; Object Lock if regulatory)
- [ ] A credential SCOPED to this app's resources only (cannot read or write any other app's)
- [ ] Credentials in the deploy platform's encrypted secrets store (NOT in the repo; the `Committed Secrets` gate scans every tracked file)

**Why**: a compromise of one app's secrets must not allow lateral movement to other apps' data, the backup bucket, or admin-plane services.

## B. Ingress routing + security headers (each app)

- [ ] Domain: `<app>.example.com` (+ `www.<app>.example.com` if applicable)
- [ ] HTTPS only (HTTP redirects to HTTPS at the ingress)
- [ ] Healthcheck endpoint `/api/health` returns 200 + JSON
- [ ] Security headers enforced **at the ingress** as a backstop — HSTS, CSP, X-Frame-Options, X-Content-Type-Options, Referrer-Policy. **MANDATORY**: never expose an app without them.
- [ ] Rate limiting at the ingress is OPTIONAL: Sovrium rate-limits its own auth and mail-sending routes per client address (see C). If a proxy sits in front, set `TRUSTED_PROXY_HOPS` to the number of proxies you actually run — with the default `0` every client shares the proxy's address, and a count higher than the real one lets a client forge its own
- [ ] Scanner-block on `/` at the ingress if wanted (returns 404 for common scanner paths like `/wp-admin`) — an ingress feature, not an engine one

**Why**: the Sovrium app emits security headers in-code (`securityHeaders`, `src/infrastructure/server/middleware/security-headers.ts`) — that is the **primary** layer. The ingress enforces the same headers as a **backstop**, so a misconfigured app no longer leaves a route bare-headed. Whatever the ingress (Caddy, nginx, a platform's router), it MUST provide this backstop. Defense-in-depth, and the backstop covers non-Sovrium routes.

## C. Authentication configuration

Per `docs/infrastructure/framework/better-auth.md`. Each line says what the engine does by default and what the operator decides.

- [ ] **`BASE_URL` set to the public https origin.** It is what the security posture keys on: a non-loopback `BASE_URL` turns on `Secure` cookies and CSRF checks, an unset or loopback one on a public bind leaves them relaxed and the startup banner prints a `⚠` line saying so. `SOVRIUM_ALLOW_INSECURE` stays **unset** (any value other than `1`/`true` refuses to start). `NODE_ENV` does not affect any of this
- [ ] **`requireEmailVerification: true` on the `emailAndPassword` strategy — the operator sets it.** The engine default is `false`
- [ ] **Password length** via `minPasswordLength` on the strategy (default 8, never below 8; at most 128 characters on every app, since `maxPasswordLength` is removed). There is **no composition policy** (no required upper/lower/digit) — Better Auth has none to turn on; prefer a longer minimum
- [ ] **Sign-in limits.** The engine keeps per-address budgets on sign-in and sign-up (20 per window), password-reset requests (10) and every mail-sending route (3–10); a per-account lockout on failed 2FA codes; the email-OTP plugin's per-code attempt cap. A per-account sign-in lockout, if you want one, goes at the ingress
- [ ] Optional TOTP (2FA) enabled for users who want it
- [ ] **Magic links: disabled** unless there's a specific UX reason (they're a phishing vector)
- [ ] **OAuth / SSO providers**: only the ones the app actually needs; an SSO provider's `domains` decides which existing accounts it may link (the `auth-sso` manual page), so declare them deliberately — document each provider in the privacy policy

**Why**: the engine's defaults are secure where it can decide (transport posture, rate limits, CSRF), and left to the operator where the right answer depends on the audience (verification, password length, providers). Auth surface is the most-attacked part of any customer-facing app.

## D. Data-handling boundaries

- [ ] User data is stored only in the per-app Managed Database (not on the host's local volume)
- [ ] User-uploaded files go to the per-app Object Storage bucket (not on the host disk)
- [ ] Audit log of significant user actions (signup, login, account deletion, admin actions) is recorded — Better Auth has hooks; route to a dedicated DB table or syslog
- [ ] Personal data retention matches the published privacy policy. What the engine enforces: an erased account is hard-deleted after a **7-day** grace window (`GRACE_PERIOD_DAYS`), the activity log keeps one year, page-view analytics keep `analytics.retentionDays` (365 when unset). Logs, the telemetry collector, backups and the object store are the operator's to expire
- [ ] `GET /api/account/export` returns the user's data as JSON (GDPR Art. 15 + 20)
- [ ] `POST /api/account/delete` starts the 7-day grace period, then hard-deletes the rows **and the files the person uploaded** (GDPR Art. 17). Files written by an automation, by `sovrium seed` or by an anonymous form are attributed to nobody and stay the operator's. That includes documents an automation generates (PDF, image, DOCX — [ADR-040](../decisions/040-document-rendering-engines.md)): an output attached to a record is erased with the record, a temporary one is swept, and one written to a bucket with neither is the operator's to expire

**Why**: GDPR rights are non-optional for EU users. Self-service endpoints reduce operator workload and prove compliance.

## E. Customer-facing legal items (skip for internal-only apps)

- [ ] Privacy policy published at `/privacy`, written by the operator for their own app: what is collected, why, how long it is kept, who receives it, and how a person exercises their rights
- [ ] Sub-processor list published at `/sub-processors`: every third party that processes the app's personal data (host, mail, storage, AI provider), with its role and location
- [ ] `/.well-known/security.txt` per RFC 9116, with at least `Contact` and `Expires`
- [ ] Terms of service at `/terms` (separate template; out of scope for this checklist)
- [ ] Cookie policy embedded in privacy policy (no banner required because all cookies are strictly necessary)
- [ ] The security contact published in `security.txt` is monitored

**Why**: GDPR + transparency requirements. Researchers want a security.txt to disclose vulnerabilities responsibly.

## F. Monitoring + observability

- [ ] Uptime monitor on `https://<app>.example.com/api/health` (every 60 s, with an alert)
- [ ] Application error tracking — an error-tracking DSN pointing at any Sentry-compatible backend (the DSN is all the app needs)
- [ ] Deploy notifications routed to the operator
- [ ] Database backups enabled on the database host (for example the managed database's automatic backups). **A `sovrium backup` archive is a master credential**: it holds every row and, when the key lives in the data directory, the `encryption-key` file — whoever holds it can decrypt stored connection tokens and, unless `AUTH_SECRET` is set separately, sign a session as any user. Encrypt archives before they leave the machine, restrict who can read them, and test a restore

**Why**: outages and errors must be visible — an uptime monitor for "is it up", error tracking for "is it working".

## G. Pre-launch verification

After all above are checked but BEFORE flipping the public DNS A record:

```bash
# Replace <app>.example.com with the app's own domain

# 1. TLS valid + correct certificate
curl -I https://<app>.example.com   # 200 or 302 to login

# 2. Security headers present
curl -fsSI https://<app>.example.com | grep -iE 'strict-transport|content-security|x-frame|x-content-type|referrer-policy'

# 3. Healthcheck returns expected JSON
curl -fsS https://<app>.example.com/api/health   # {"status":"ok",...}

# 4. Rate limiting fires (sign-in budget: 20 per window, 60 s unless RATE_LIMIT_WINDOW_SECONDS says otherwise)
for i in {1..25}; do curl -o /dev/null -s -w "%{http_code}\n" -X POST https://<app>.example.com/api/auth/sign-in/email -H 'content-type: application/json' -d '{"email":"x@example.com","password":"wrong-password"}'; done
# Expected: the first 20 → 401, then 429 (rate-limited). Behind a proxy, a 429 from
# the first request means TRUSTED_PROXY_HOPS is too low and every client shares one address

# 4b. Secure posture: the session cookie carries Secure (BASE_URL is the public origin)
curl -s -o /dev/null -D - -X POST https://<app>.example.com/api/auth/sign-in/email -H 'content-type: application/json' -d '{"email":"<a real account>","password":"<its password>"}' | grep -i '^set-cookie' | grep -i secure

# 5. Privacy + security.txt are reachable
curl -fsS https://<app>.example.com/privacy | head -20
curl -fsS https://<app>.example.com/.well-known/security.txt

# 6. Account lifecycle endpoints work
# (manual signup → export → delete in UI)

# 7. Deploy pipeline fires on a tag push (or manual dispatch)
```

If any check fails, fix before flipping DNS. The IP allowlist on the route can be temporarily set to operator-only to test from a real browser without exposing the app publicly.

## H. Post-launch (first 7 days)

- [ ] Daily uptime-monitor check (whatever monitor watches the app from outside)
- [ ] Daily error-tracker / error-log skim
- [ ] After 7 days: review auth-attempt rate-limit logs for unexpected patterns
- [ ] After 30 days: review GDPR rights endpoint usage (export + delete invocations)

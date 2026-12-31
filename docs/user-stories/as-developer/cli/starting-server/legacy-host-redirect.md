# Legacy Host Redirect

> **Feature Area**: CLI - Legacy Host → Canonical Path 301 Redirect
> **Source**: `src/infrastructure/server/middleware/host-redirect.ts`, `src/infrastructure/server/server.ts`
> **E2E Specs**: `specs/cli/starting-server/legacy-host-redirect.spec.ts`

---

## Overview

When an application moves behind a new canonical origin — for example the docs zone migrating from `docs.example.com` to `/{lang}/docs` under the main site — inbound links and bookmarks still hit the old host. Sovrium provides an **env-var-gated** middleware that issues a single, path- and query-preserving `301 Moved Permanently` from the legacy host to the canonical origin, so old URLs keep working without a per-route redirect map.

The capability is controlled entirely by environment variables (operator-controlled, never schema): when both `SOVRIUM_REDIRECT_HOST` and `SOVRIUM_REDIRECT_HOST_TARGET` are set, a request whose `(X-Forwarded-)Host` matches the legacy host is redirected to `BASE_URL` + target prefix + the original path + the original query string. When either variable is unset the middleware is a complete no-op, so it never affects other deployments or specs, and a request whose host does not match is served normally.

---

## US-CLI-STARTING-SERVER-LEGACY-HOST-REDIRECT: Legacy Host → Canonical Path Redirect

**As a** developer migrating an app behind a new canonical origin,
**I want to** redirect requests from a legacy host to the canonical origin under a target path prefix, preserving the path and query string,
**so that** existing links and bookmarks keep working with a single permanent redirect and no per-route configuration.

### CLI Usage

```bash
# Gate the redirect on both env vars; requests to the legacy host 301 to BASE_URL + target.
SOVRIUM_REDIRECT_HOST=docs.example.com \
SOVRIUM_REDIRECT_HOST_TARGET=/en/docs \
BASE_URL=https://canonical.example.com \
sovrium start app.json

# With either env var unset, the middleware is a complete no-op.
sovrium start app.json
```

Example: with the variables above, `GET /getting-started?utm=x` sent with `Host: docs.example.com` returns a `301` to `https://canonical.example.com/en/docs/getting-started?utm=x`.

### Acceptance Criteria

| Spec ID                                          | Criterion                                                                                                                       | Status |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-STARTING-SERVER-LEGACY-REDIRECT-001          | Matching legacy host at root 301s to the canonical origin + target prefix (no trailing slash)                                   | ✅     |
| CLI-STARTING-SERVER-LEGACY-REDIRECT-002          | Matching legacy host at a deep path appends the path under the target prefix                                                    | ✅     |
| CLI-STARTING-SERVER-LEGACY-REDIRECT-003          | The query string is preserved through the redirect                                                                              | ✅     |
| CLI-STARTING-SERVER-LEGACY-REDIRECT-004          | A non-matching host is served normally (not redirected)                                                                         | ✅     |
| CLI-STARTING-SERVER-LEGACY-REDIRECT-005          | Unset redirect env vars are a complete no-op (matching host still served)                                                       | ✅     |
| CLI-STARTING-SERVER-LEGACY-REDIRECT-006          | With no declared proxy, a client-sent `X-Forwarded-Host` naming the legacy host does not redirect; the `Host` itself still does | ✅     |
| CLI-STARTING-SERVER-LEGACY-REDIRECT-REGRESSION   | Full legacy-host-redirect workflow                                                                                              | ✅     |
| CLI-STARTING-SERVER-LEGACY-REDIRECT-REGRESSION-2 | Only a declared proxy may name the legacy host in a forwarding header                                                           | [ ]    |

### A forwarded host needs a declared proxy (`-006`)

`X-Forwarded-Host` is written by a reverse proxy, and any client can also send it. So an instance believes it only when `TRUSTED_PROXY_HOPS` declares a proxy, for the address it prints (DEC-213) and for this redirect (DEC-215). The criteria above name the legacy host in that header, so their spec boots behind a declared proxy (`TRUSTED_PROXY_HOPS: '1'`). A deployment that points the retired domain straight at the instance is unaffected: its requests carry the retired name in `Host`.

### Implementation References

- **Gate (006)**: `src/infrastructure/server/middleware/host-redirect.ts` — reads `X-Forwarded-Host` only when `isBehindDeclaredProxy()` (`src/domain/kernel/url/request-base-url.ts`, the gate `trustedForwarding` uses), else `Host`.
- **Source**: `src/infrastructure/server/middleware/host-redirect.ts` (`hostRedirect`), mounted as early middleware in `src/infrastructure/server/server.ts` (`createHonoApp`)
- **E2E Spec**: `specs/cli/starting-server/legacy-host-redirect.spec.ts`
- **Env vars**: `SOVRIUM_REDIRECT_HOST`, `SOVRIUM_REDIRECT_HOST_TARGET`, `BASE_URL` — operator-controlled; there is no AppSchema field (host/redirect config is deployment-level, not app config)

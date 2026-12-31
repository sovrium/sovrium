# Security checklist

Run on **every** audit, whatever its scope. Source of truth for the pre-launch items:
`docs/architecture/patterns/pre-launch-security-checklist.md` (codebase) and, for deploy-time items,
`docs/architecture/patterns/per-app-security-baseline.md`.

**Report, do not fix.** A security finding is Critical by default: report it with severity, location,
risk and the E2E coverage it needs. Fix it only with explicit approval. A vulnerability is never an
issue: it takes the private-advisory route of `.claude/rules/issues.md` §2, and
`release-manager` creates the draft.

## 1. Pre-launch checklist

Report each row as checked, found, or not applicable to the scope.

| Check | What to verify in `src/` |
| --- | --- |
| Security headers and CSP | `secureHeaders` in `src/infrastructure/server/server.ts` emits HSTS, `X-Content-Type-Options`, `X-Frame-Options`, Referrer-Policy, COOP and CORP, `Permissions-Policy` and a CSP. Flag a missing or weakened header. |
| CORS not wildcard | `trustedOrigins` derives from `BASE_URL`, the app's own origin. Flag any `'*'` or wildcard allowlist. |
| One XSS sanitizer | Every `dangerouslySetInnerHTML` of user or record content goes through `sanitizeRichTextHTML` (`src/domain/kernel/sanitize/html-sanitization.ts`). Flag a second sanitizer, or browser-only `dompurify` under SSR (a silent no-op without `window`). |
| SQL parameterisation | Runtime queries bind values with Drizzle (`` sql`${value}` ``); identifiers go through `validateColumnName` or `validateTableName` and `sql.identifier()`. `escapeSqlString` is for DDL generation only (CREATE VIEW, CREATE TRIGGER): flag it on a runtime query path. |
| No env in the client bundle | No `process.env` or `Bun.env` in `src/presentation/islands/` or anything `src/presentation/islands/island-registry.ts` reaches. Flag an SSR-only module leaking into the island tree. |
| No raw DB rows in responses | Every response is shaped by the Effect Schema contracts in `src/domain/models/api/` before `c.json(...)`. Flag a handler returning rows (password hashes, tokens, internal columns, another user's data). |
| No secrets in logs | No `console.*` or logger prints headers, tokens, request bodies, auth objects or env values. |
| Auth before logic | A route enforces authentication (`requireSession`) before sensitive logic and checks object-level access; an unauthorised caller gets **404**, never 403 and never data. |
| DOM value to a URL | A `getAttribute` or `textContent` value reaching `location.*` or a `src`, `href` or `action` goes through `toSafeRedirectPath` or `toSafeAssetUrl` (`src/domain/kernel/url/`); a `mailto:` or `tel:` through `toSafeContactAddress`. |
| GDPR | A feature touching user data has export and erasure coverage; erasure hard-deletes. |

## 2. Vulnerability classes

Look for each in the scope, beyond the table:

- input validation gaps (an unvalidated body, query or header);
- missing authentication or permission checks, field-level permission bypass;
- data exposure in responses, logs or error messages;
- injection: SQL, command, a config-derived string spliced into CSS, SQL or code;
- XSS: unescaped user input in rendering;
- CSRF on a state-changing route;
- rate limiting on an expensive operation;
- file uploads without type or size checks;
- hard-coded secrets or keys;
- an error message that leaks internals;
- a check made outside the transaction that writes (count-then-insert races).

For a finding in new code, check whether the released code path had the same flaw and say so: that
decides whether it is a security-fork candidate.

## 3. Hand-off to `product-specs-architect`

You recommend coverage; you do not own `specs/`. Hand off when a Critical or High finding was fixed and
nothing in `specs/` would catch its return, when a pre-launch item has no behavioural spec asserting
it, or when you declined to fix a finding and its intended behaviour needs pinning first.

Pass:

1. the vulnerability class and location (file and symbol), stated as **behaviour**;
2. the attack shape: the request an attacker sends and the response the system must return (for
   authorisation, almost always "404, never 403, never data");
3. whether the fix has landed (a spec against unfixed code is RED by design: say which you intend);
4. the existing spec to extend, in preference to a new file.

Do not hand off a finding with no observable behaviour at the HTTP or UI boundary (a hard-coded
constant, an unreachable advisory, logging hygiene): it stays a report item, or becomes a lint rule
proposal for `repo-toolchain-architect`. A spec that cannot fail without the vulnerability is
permanent suite cost, not a security spec.

## 4. Report format

```markdown
#### Security: <class>
**Location**: `src/<path>:<line>` (`<symbol>`)
**Risk**: <what an attacker gains, and who>
**Released before?**: <yes, since vX / no, new code>
**Severity**: Critical | High
**Recommended fix**: <the change>
**E2E coverage**: <the attack shape the spec must assert; the spec to extend>
**Action**: AWAITING HUMAN APPROVAL
```

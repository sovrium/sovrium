# Network Access

> **Feature Area**: Infrastructure - Platform-Wide Security Guarantees
> **Schema**: `src/domain/models/app/auth/network-access.ts` (`auth.networkAccess`); `src/domain/models/process-env/console-allowed-networks.ts` (`SOVRIUM_CONSOLE_ALLOWED_NETWORKS`); the range reader both use, `src/domain/kernel/url/network-range.ts`
> **E2E Specs**: `specs/security/network-access.spec.ts`
> **Decision**: DEC-1374
> **Status**: `[x]` Complete

---

## Overview

Some teams only let their accounting staff into the books from the office, or keep the administration of an app behind the company VPN. A stolen password or a session cookie copied off a laptop should then open nothing from anywhere else. Notion and Google Workspace call this IP allow-listing; Supabase restricts which networks reach a project.

### Competitive Landscape

| Platform             | Implementation                                            | Strengths             | Limitations                                     |
| -------------------- | --------------------------------------------------------- | --------------------- | ----------------------------------------------- |
| **Notion**           | Allowed IP ranges for the workspace, enterprise plan      | One list for everyone | Not per role; the whole workspace or nothing    |
| **Google Workspace** | Context-aware access: rules by network, per app and group | Per group and per app | Needs the premium edition and its admin console |
| **Supabase**         | Network restrictions on the database connection           | Simple CIDR list      | Covers the database, not the API or dashboard   |
| **Retool**           | IP allow-listing on self-hosted through the reverse proxy | Fits the deployment   | Outside the product: one rule for all users     |

### Sovrium Approach

Who may use which part of the app from where is a decision about the app, so it is configuration: `auth.networkAccess` holds rules per role and per surface. Where the operator console answers from is a decision about the deployment, so it is an environment variable, `SOVRIUM_CONSOLE_ALLOWED_NETWORKS`. Outside its networks, an account's credential is simply ignored: the request is answered as if it carried none, so a stolen session learns nothing about what it could open.

---

## US-SECURITY-NETWORK-ACCESS: IP Allow-Lists

**As a** developer,
**I want to** limit the networks from which the accounts of chosen roles may use the app's pages, its API or the operator console,
**so that** a stolen password, session or API key opens nothing from outside the networks I trust.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  roles:
    - name: accountant
      level: 30
  networkAccess:
    - roles: [admin]
      surfaces: [console, api]
      allow: [203.0.113.0/24, 2001:db8:42::/48]
    - roles: [accountant]
      allow: [203.0.113.0/24]
```

```bash
# The deployment's own network for the operator console
SOVRIUM_CONSOLE_ALLOWED_NETWORKS=203.0.113.0/24,2001:db8:42::/48
```

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                                                                                                                         | Status |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-SECURITY-NETWORK-ACCESS-001 | An account whose rules leave it no surface from the client's address cannot sign in there, and is answered exactly as a wrong password is, while an account no rule covers signs in from the same address                                                                                                         | ✅     |
| API-SECURITY-NETWORK-ACCESS-002 | A rule limited to the console leaves the API open to the same administrator, while her console request is answered as the same request with no credential                                                                                                                                                         | ✅     |
| API-SECURITY-NETWORK-ACCESS-003 | A session and an API key opened from an allowed network are answered as requests with no credential when used from another address, and work again from the allowed network                                                                                                                                       | ✅     |
| API-SECURITY-NETWORK-ACCESS-004 | Without a declared reverse proxy, an `X-Forwarded-For` naming an allowed address does not let a covered account in from elsewhere                                                                                                                                                                                 | ✅     |
| API-SECURITY-NETWORK-ACCESS-005 | `SOVRIUM_CONSOLE_ALLOWED_NETWORKS` answers every console request from another address with 404, signed in or not, while the app's pages and API keep answering                                                                                                                                                    | ✅     |
| API-SECURITY-NETWORK-ACCESS-006 | A rule naming a role the app does not have refuses to start and names the role, and a `SOVRIUM_CONSOLE_ALLOWED_NETWORKS` entry that is not a network, or a value listing none, refuses to start naming it                                                                                                         | ✅     |
| API-SECURITY-NETWORK-ACCESS-007 | A sign-in with an emailed code from an address that leaves the account no surface opens no session, answers as a wrong code does and returns neither a token nor the account, while the same sign-in from an allowed network succeeds                                                                             | ✅     |
| API-SECURITY-NETWORK-ACCESS-008 | The OAuth profile endpoint answers a bearer token used from another address as a request carrying no token, and answers it from an allowed network                                                                                                                                                                | ✅     |
| API-SECURITY-NETWORK-ACCESS-009 | An OAuth access token on the MCP endpoint used from another address is answered as the same request carrying no token, and works again from an allowed network                                                                                                                                                    | ✅     |
| API-SECURITY-NETWORK-ACCESS-010 | A password longer than the instance accepts gets the same answer for an account the network refuses as for an account no rule covers and for an unknown address                                                                                                                                                   | ✅     |
| API-SECURITY-NETWORK-ACCESS-011 | A session used from another address cannot download a bucket file, whatever its name ends with, and downloads it again from the allowed network                                                                                                                                                                   | ✅     |
| API-SECURITY-NETWORK-ACCESS-012 | A password sign-up from an address where a new account's role reaches no surface is refused before anything is made: no account, no credential, no welcome email and no sign-up automation run, while the same sign-up from an allowed address signs in                                                           | ✅     |
| API-SECURITY-NETWORK-ACCESS-013 | An OAuth access token used on the MCP endpoint from an address its account's rules do not allow reaches the operator's security events as `auth.network.refused`, naming the account, the address and the `api` surface, exactly as an API key ignored the same way does, and no event holds the token or the key | ✅     |

### The rules

- **A rule** has `allow` (IPv4 or IPv6 addresses and CIDR ranges), optional `roles` (omitted: every signed-in account) and optional `surfaces` among `app` (pages, their Markdown twins, forms), `api` (the HTTP API and the MCP endpoint) and `console` (the operator console at `/_admin`). Omitted, a rule covers all three.
- **Which rules apply**: for a signed-in account on a surface, every rule naming both. None: nothing is restricted. Some: the client address must fall in one of their `allow` lists.
- **Outside them**, the session cookie or API key is ignored, and the request is answered as the same request without a credential would be (a sign-in redirect, a 401, a public page). Nothing distinguishes "your network is not allowed" from "you are signed out", by design.
- **Signing up** with a password, when sign-up is open and needs no confirmation, is refused from an address where the role a new account receives reaches no surface, before the account is made: the answer is 400 `FAILED_TO_CREATE_SESSION`, and no account, credential, welcome email or sign-up automation run is left behind. A sign-up that opens no session (confirmation required, or a claimed domain's) is not refused here: its account is judged when it first signs in.
- **Signing in** from an address where the account's rules leave no surface reachable opens no session, by every method: a password is refused exactly as a wrong password is, and an emailed code, a sign-in link, a passkey or a social provider each fail as that method fails for any other reason, without a token or the account in the answer. The refusal is logged at warning level with the account and the address, so an administrator can explain it. From an address where some surface stays reachable, the sign-in succeeds and the rules apply surface by surface.
- **Tokens are credentials too**: an OAuth access token on the MCP endpoint or on the OAuth profile endpoint (`/api/auth/oauth2/userinfo`) is judged on the `api` surface like a session or an API key, and from an address its account's rules do not allow it is answered as the same request carrying no token. Refreshing a token (`POST /oauth2/token` with a refresh token) and a public client's introspection follow the same `api` rules: from an address the account's rules do not allow, a refresh is answered as an invalid grant (400 `invalid_grant`) and an introspection as an inactive token (`active: false`), so neither tells the holder whether the token is good.
- **AI clients in someone else's cloud.** Claude on the web, the desktop app and mobile call the MCP endpoint from Anthropic's servers, not from the person's network. For an account whose rules cover the `api` surface, the person can sign in and allow Claude from her office, and every call it then makes is answered as a call without a token. The rule is the operator's intent and the engine never loosens it nor keeps a list of a vendor's addresses: the operator who wants hosted Claude adds the addresses Anthropic publishes to the rule, for the roles that use it. The console's Connect Claude card warns when MCP is on and a rule covers the API (`ADMIN-DASHBOARD-DEV-DOCS-046`), and each refused call is a security event like any other ignored credential (`-013`). DEC-1374 amendment A1.
- **The client address** is read as every limit reads it: the connecting address, or `X-Forwarded-For` only as far as `TRUSTED_PROXY_HOPS` declares proxies. An IPv4-mapped IPv6 address is its IPv4 address.
- **`SOVRIUM_CONSOLE_ALLOWED_NETWORKS`** limits the console for everybody, before any session is read: from another address every `/_admin` request, its sign-in page included, answers 404. It sits beside `auth.networkAccess`; both apply.
- **Refused**: a network that is not an address or a range, a range with host bits set (`203.0.113.7/24`), an empty `allow`, `roles` or `surfaces`, an unknown surface, a role the app does not declare. A malformed `SOVRIUM_CONSOLE_ALLOWED_NETWORKS` entry, or a value of separators only, refuses to start.
- **Lockout recovery** is the configuration: whoever edits the app file or the environment lets an administrator back in. No HTTP route reopens a closed network.
- **Not covered here**: a per-table or per-field network rule, and a time-of-day rule.

### Implementation References

- **Client address**: `getRequestClientIp` (`src/presentation/api/middleware/client-ip.ts`), governed by `TRUSTED_PROXY_HOPS` (`forwarded-host-trust.md`, `api-ip-ceiling.md`)
- **Where the credential is read**: the session extraction every API route and page shares, and the API-key path (`api-keys.md`)
- **Console guard**: `admin-plane-role-guard.md`

---

## Related stories

- Sensitive fields whose download, copy and print are withheld, and data-loss rules on values: `data-loss-prevention.md` (`US-SECURITY-DATA-LOSS-PREVENTION`, DEC-1392)
- Security events streamed to the operator's SIEM: `../infrastructure/observability.md` (`US-INFRASTRUCTURE-OBSERVABILITY-SECURITY-EVENTS`, DEC-1393), where a credential ignored by a network rule is the event `auth.network.refused`

---

## Coverage Summary

| User Story                 | Title          | Spec Count | Status   |
| -------------------------- | -------------- | ---------- | -------- |
| US-SECURITY-NETWORK-ACCESS | IP Allow-Lists | 13         | Complete |
| **Total**                  |                | **13**     |          |

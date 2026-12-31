# Admin Bootstrap

> **Feature Area**: Authentication - Admin Account Creation
> **Schema**: `src/domain/models/app/auth/`
> **API Routes**: Bootstrap on server startup
> **E2E Specs**: `specs/api/auth/admin/bootstrap/`

---

## Overview

Sovrium supports automatic admin account creation on first startup using environment variables. This allows deployers to provision the initial administrator without manual database operations. The bootstrap process validates credentials, prevents duplicates, and logs the operation securely.

Operators have three ways to provision the first admin:

1. **`AUTH_ADMIN_*` env vars** — set them, restart, the admin is created on first boot.
2. **One-time token printed in the startup banner** — when the server boots with no users and no `AUTH_ADMIN_EMAIL`, a 64-hex token is rendered inline in the clean startup banner (as a `→ First-admin token (POST /api/admin/bootstrap/claim):` line) and can be claimed exactly once within 1 hour via that endpoint.
3. **`sovrium admin create <email>` CLI** — works against the configured database (DATABASE_URL or the default SQLite file) without requiring an `app.yaml`. Prompts for the password interactively, or accepts `--password <value>` in non-interactive shells.

---

## US-USER-MGMT-ADMIN-BOOTSTRAP: Admin Bootstrap on First Startup

**As a** business admin,
**I want to** have an admin account automatically created on first startup,
**so that** I can access the admin panel without manual database operations.

### Configuration

```bash
# Environment variables for admin bootstrap (all required for env-var path)
AUTH_ADMIN_EMAIL=admin@example.com
AUTH_ADMIN_PASSWORD=<choose a long password>
AUTH_ADMIN_NAME=System Administrator  # Optional, defaults to "Administrator"
```

### App Schema

```yaml
auth:
  strategies:
    - type: emailAndPassword
# Admin features are always enabled when auth is configured.
# Bootstrap uses AUTH_ADMIN_EMAIL / AUTH_ADMIN_PASSWORD env vars.
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                         | Status |
| ----------------------------------- | ----------------------------------------------------------------- | ------ |
| API-AUTH-ADMIN-BOOTSTRAP-001        | Creates admin account on first startup when env vars are set      | ✅     |
| API-AUTH-ADMIN-BOOTSTRAP-002        | Creates admin with verified email status                          | ✅     |
| API-AUTH-ADMIN-BOOTSTRAP-003        | Allows admin to access admin-only endpoints after bootstrap       | ✅     |
| API-AUTH-ADMIN-BOOTSTRAP-004        | Does not create duplicate admin on subsequent startups            | ✅     |
| API-AUTH-ADMIN-BOOTSTRAP-005        | Does not modify existing user if email exists with different role | ✅     |
| API-AUTH-ADMIN-BOOTSTRAP-006        | Does not create admin when email env var is missing               | ✅     |
| API-AUTH-ADMIN-BOOTSTRAP-007        | Does not create admin when password env var is missing            | ✅     |
| API-AUTH-ADMIN-BOOTSTRAP-008        | Creates admin with default name when name env var is missing      | ✅     |
| API-AUTH-ADMIN-BOOTSTRAP-009        | Does not create admin with invalid email format                   | ✅     |
| API-AUTH-ADMIN-BOOTSTRAP-010        | Does not create admin with password shorter than minimum length   | ✅     |
| API-AUTH-ADMIN-BOOTSTRAP-011        | Does not create admin when admin plugin is not enabled            | ✅     |
| API-AUTH-ADMIN-BOOTSTRAP-012        | Does not create admin when auth is completely disabled            | ✅     |
| API-AUTH-ADMIN-BOOTSTRAP-013        | Logs admin creation success without exposing password             | ✅     |
| API-AUTH-ADMIN-BOOTSTRAP-REGRESSION | Admin bootstrap workflow completes successfully                   | ✅     |

### Implementation References

---

## Regression Tests

| Spec ID                               | Workflow                                        | Status |
| ------------------------------------- | ----------------------------------------------- | ------ |
| `API-AUTH-ADMIN-BOOTSTRAP-REGRESSION` | Admin bootstrap workflow completes successfully | ✅     |

---

## Coverage Summary

| User Story            | Title                      | Spec Count            | Status   |
| --------------------- | -------------------------- | --------------------- | -------- |
| US-AUTH-BOOTSTRAP-001 | Admin Bootstrap on Startup | 13                    | Complete |
| **Total**             |                            | **13 + 1 regression** |          |

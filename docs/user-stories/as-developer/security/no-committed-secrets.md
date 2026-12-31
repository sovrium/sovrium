# No Committed Secrets (.env CI Guard)

> **Feature Area**: Infrastructure - Pre-Launch Security / Repository Hygiene
> **Implementation**: `scripts/quality/check-env-secrets.ts` (wired into `scripts/quality/check-quality.ts`), root `.gitignore`, `src/admin/.env.example`
> **Unit Test**: co-located test for `scripts/quality/check-env-secrets.ts`

---

## Overview

No `.env*` file in the repository holds a real value:

- The committed files are **`.env.example`** files, with placeholders only.
- The real `.env.dev` files are gitignored, so operators keep local secrets untracked.
- A Tier-1 quality guard (`scripts/quality/check-env-secrets.ts`) **fails** when
  any committed `.env*` file contains a value that is neither empty nor a known
  placeholder (`change-me`, `preview-dummy`, etc.).
- Preview DX for `bun run app:*` needs no encryption-key entry in the
  `.env.example` files at all. Each preview generates its own key on first boot
  and persists it under the `SOVRIUM_DATA_DIR` those files already set.

> **Note**: there is no E2E `.spec.ts` for this story: it is a build and CI-time
> guard, held by the script's unit test, not a runtime behaviour.

---

## US-SECURITY-NO-COMMITTED-SECRETS: No Non-Placeholder Secrets in Committed .env Files

**As a** developer,
**I want to** have CI fail when any committed `.env*` file contains a real
(non-placeholder) secret, with the per-app dev env files renamed to
`.env.example` and the real `.env.dev` gitignored,
**so that** credentials are never leaked through version control and the
"vibe-coded committed secret" failure mode is designed out.

### Acceptance Criteria

| Criterion                                                                                                               | Owner       | Status |
| ----------------------------------------------------------------------------------------------------------------------- | ----------- | ------ |
| The committed `.env.dev` files are renamed to `.env.example` (placeholders only)                                        | implementer | ✅     |
| Root `.gitignore` ignores `apps/*/.env.dev` (real local env stays untracked)                                            | implementer | ✅     |
| `scripts/quality/check-env-secrets.ts` fails on a committed `.env*` value that is neither empty nor a known placeholder | implementer | ✅     |
| The guard is wired into `scripts/quality/check-quality.ts` as a Tier-1 step                                             | implementer | ✅     |
| A placeholder value (`change-me`, `preview-dummy`, empty) passes; a real-looking secret fails                           | implementer | ✅     |
| The renamed `.env.example` files carry no encryption-key entry; each preview generates and persists its own             | implementer | ✅     |

### Implementation References

- **Guard script**: `scripts/quality/check-env-secrets.ts`
- **Wiring**: `scripts/quality/check-quality.ts` (a Tier-1 step)
- **Renamed files**: `src/admin/.env.example`
- **Ignore rule**: root `.gitignore`
- **Preview scripts**: `package.json` (`app:admin`, `app:template`)
- **Checklist**: `docs/architecture/patterns/pre-launch-security-checklist.md` (exposed secrets)

---

## Coverage Summary

| User Story                       | Title                                | Coverage                 | Status      |
| -------------------------------- | ------------------------------------ | ------------------------ | ----------- |
| US-SECURITY-NO-COMMITTED-SECRETS | No Committed Secrets (.env CI guard) | Guard script + unit test | ✅ Complete |

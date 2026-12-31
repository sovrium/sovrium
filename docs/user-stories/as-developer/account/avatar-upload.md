# Account Avatar Upload

> **Feature Area**: API - Account Self-Service — profile image
> **Implementation**: `src/presentation/api/auth/` (account avatar route), `src/infrastructure/auth/better-auth/auth.ts` (`buildAuthHooks`) and `avatar-url-guard.ts` (the `image` guard), `src/infrastructure/storage/` (existing storage service)
> **Schema**: `src/domain/models/api/auth/account/account.ts` (avatar upload response; `accountExportProfileSchema.image`, see Implementation Notes)
> **API Routes**: `POST /api/account/avatar`, `DELETE /api/account/avatar`
> **E2E Specs**: `specs/account/avatar-upload.spec.ts`
> **Status**: `[x]` Complete
> **Decisions**: DEC-081, DEC-101 (the design)

---

## Overview

`auth.user.image` is read in several places, and Better Auth's own `/update-user`
(`vendor/better-auth/packages/better-auth/src/api/routes/update-user.ts`) can write
it. An avatar is drawn into other people's browsers, so the value has to be one this
instance issued. The story is therefore two halves: a route that lets a person set
her avatar, and a guard (`-007`) that refuses any other client-supplied value on
every road that writes the column.

The readers, and which of them expose `image` **over HTTP**:

| Reader                                                                              | What it does with `image`                     | Reachable over HTTP as                   |
| ----------------------------------------------------------------------------------- | --------------------------------------------- | ---------------------------------------- |
| `infrastructure/database/repositories/auth/user-directory-repository-live.ts:71,81` | selects `id, name, image` for the user picker | `GET /api/users/directory` ✅            |
| `infrastructure/database/repositories/auth/user-presence-repository-live.ts`        | joins it onto presence rows                   | presence payloads                        |
| `application/use-cases/tables/activity-programs.ts:49`                              | attaches it to activity actors                | activity feed                            |
| `application/use-cases/tables/comment-programs.ts:75`                               | attaches it to comment authors                | comment threads                          |
| `application/use-cases/auth/account.ts:155`                                         | returns it in the account export payload      | `GET /api/account/export` → `profile` ✅ |

`GET /api/admin/users` is not one of them: it returns
`{ users: [{ id, email, name, role, banned }], total, appliedQuery }`, with no
`image` field.

---

## US-ACCOUNT-AVATAR-UPLOAD: a user can set and clear their own profile image

**As a** signed-in user,
**I want to** upload a profile image and remove it again,
**so that** the avatar Sovrium renders in the user directory, presence
indicators, activity feed and comment threads shows me rather than a placeholder —
and so that nobody can point my avatar, or theirs, at content Sovrium does not host.

### Behavior

- Upload accepts an image, **validates it by decoding the bytes** (not by trusting
  the client-declared MIME type), stores it through the existing storage service
  (local or S3 per `STORAGE_PROVIDER` — no new provider, no base64 in the DB), and
  writes the resulting URL to `auth.user.image`.
- **The write rides on Better Auth's own user-update path**, so `setSessionCookie`
  refreshes the cached user object. A direct SQL write to the column would leave
  the signed session cookie holding a stale `user.image` until the next sign-in.
- **Self-service only.** The route operates on the authenticated caller; there is
  no `:userId` parameter, matching the account endpoints' existing
  no-client-supplied-id construction.
- **The direct writer is constrained.** `POST /api/auth/update-user` accepts
  `image` only as `null` (clear) or a URL this instance issued. Anything else is 400.
- **Delete clears it** — the column returns to null and the stored object is
  removed, so "remove my photo" is an erasure and not a dangling object.
- **The avatars bucket is public.** An avatar is rendered to every other user by
  construction, so a private bucket would emit `<img>` tags that 404 for everyone
  but the owner.
- **GDPR (S5)**: the avatar is personal data. Account export includes its URL and
  account erasure removes the stored object as well as the column.
- **Eco (R1)**: served as **WebP** by the runtime transform and lazily loaded,
  like every other image Sovrium renders. Not configurable, and not AVIF — this is
  the runtime encode path, which has no AV1 encoder on Linux, where the shipped
  binary actually runs. R1's AVIF clause is the decode side and covers committed
  static assets only.

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                                                                                                          | Status |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-ACCOUNT-AVATAR-001 | `POST /api/account/avatar` stores an image via the storage service and sets `auth.user.image` to a URL this instance issued, for the caller ONLY                                                                                                                   | ✅     |
| API-ACCOUNT-AVATAR-002 | The stored avatar reaches the reader that projects `image` over HTTP: the `GET /api/users/directory` row carries the new URL                                                                                                                                       | ✅     |
| API-ACCOUNT-AVATAR-003 | `DELETE /api/account/avatar` clears the column AND removes the stored object (no dangling orphan)                                                                                                                                                                  | ✅     |
| API-ACCOUNT-AVATAR-004 | A file that is not a decodable image is refused even when it DECLARES `image/png`, and the existing avatar is unchanged                                                                                                                                            | ✅     |
| API-ACCOUNT-AVATAR-005 | An unauthenticated caller receives **401**; the route exposes no `:userId`, so another user's avatar is unreachable by construction                                                                                                                                | ✅     |
| API-ACCOUNT-AVATAR-006 | Account erasure removes the stored avatar object as well as the row (GDPR Art. 17: hard delete, no orphan in the bucket)                                                                                                                                           | ✅     |
| API-ACCOUNT-AVATAR-007 | No client route can set `image` to a URL this instance did not issue. An external host, a `javascript:` URI and a foreign path are each 400 on `POST /api/auth/update-user` AND on the unauthenticated `POST /api/auth/sign-up/email`, and the column is untouched | ✅     |
| API-ACCOUNT-AVATAR-008 | An app declaring NO `avatars` bucket still stores an avatar and serves it back to the signed-in owner. The engine owns the location, so an embedded console never has to ask its host to have declared one                                                         | ✅     |
| API-ACCOUNT-AVATAR-009 | An avatar in the engine-owned location is readable by any signed-in user and **404**s for an anonymous one. It is rendered into other people's browsers, so it cannot be owner-only, and 404 rather than 403 keeps it unenumerable                                 | ✅     |
| API-ACCOUNT-AVATAR-010 | A host that DOES declare its own `avatars` bucket keeps that bucket's rules: the engine-owned fallback is a fallback, and never overrides a declaration                                                                                                            | ✅     |

### Implementation Notes

- **The write rides on Better Auth.** Its `/update-user` writes the column, is
  session-scoped and refreshes the session cookie. Sovrium owns the **upload, the
  URL derivation, the object lifecycle, and the guard**.
- **The guard sits in the `before` hook** (`buildAuthHooks`), where
  `applyAdminRoleGuards` and `validateAdminCreateUserPassword` also stand, because
  Better Auth owns the write.
- **The storage service is the ordinary one.** `STORAGE_PROVIDER` resolves local
  or S3; an avatar is an ordinary object in an ordinary bucket.
- **The URL is a relative, same-origin path** (`/api/buckets/avatars/files/<key>`),
  not an absolute URL: an absolute one stored in a row breaks when the instance
  moves domain or sits behind a different proxy. `accountExportProfileSchema.image`
  accepts that shape, or null.
- **There is no `GET /api/account`.** Two endpoints read the column:
  `GET /api/account/export` → `profile.image` (the caller's own view) and
  `GET /api/users/directory` → `users[].image`.
- **Erasure reads `auth.user.image` before the row is deleted**, and removes the
  object it names: deleting the `user` row does not delete a bucket object.
- **Security (S4)**: validate by decoding, never trust the client-declared MIME,
  enforce a size cap server-side, and shape the response through the schema in
  `src/domain/models/api/`.

### Implementation References

- **The column**: `src/infrastructure/auth/better-auth/schema-tables.ts:35` (pg) / `src/infrastructure/database/drizzle/schema-sqlite/auth-tables.ts:25` (sqlite)
- **The existing writer**: `vendor/better-auth/packages/better-auth/src/api/routes/update-user.ts`
- **The hook**: `src/infrastructure/auth/better-auth/auth.ts` → `buildAuthHooks`
- **Readers**: `user-directory-repository-live.ts:71,81`, `user-presence-repository-live.ts`, `activity-programs.ts:49`, `comment-programs.ts:75`, `account.ts:155`
- **Upload path**: `src/presentation/api/buckets/routes.ts:598-685` (`createHandlePostBucketFile`, `persistUpload`, `validateUploadFile`, `buildUploadStorageKey`)
- **Image decode**: `src/infrastructure/storage/image-processor.ts`, `bun-image.ts`
- **Console profile page, which carries no avatar control**: `src/admin/config/pages/profile.ts` (`/profile`)
- **Erasure path**: `src/infrastructure/database/account-purge.ts` (`purgeAccount`), coverage manifest `account-purge-coverage.ts`
- **E2E Spec**: `specs/account/avatar-upload.spec.ts`
- **Decisions**: DEC-081 and DEC-101 in `docs/user-stories/decisions.md`

---

## Out of scope

- Operator-set avatars for OTHER users — this US is self-service only.
- Image cropping, resizing or moderation UI.
- Gravatar or any external avatar service — that would be an outbound dependency on a third party for every rendered user row (digital sovereignty).

## Dependencies

- **`US-BUCKETS-*`** — the storage service that holds the object.
- **`US-ACCOUNT-ACCOUNT-DELETION`** — AC-006 extends its purge coverage.
- **`US-ACCOUNT-DATA-EXPORT`** — the avatar URL belongs in the export footprint, and AC-007 is what stops a user breaking that export.

---

## Regression Tests

| Spec ID                         | Workflow                                                                                                                                   | Status |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| `API-ACCOUNT-AVATAR-REGRESSION` | Refuse anonymous, upload an avatar, see it in the directory, refuse a forged type and a foreign URL, clear it, and purge the account clean | `[ ]`  |

---

## Coverage Summary

| User Story               | Title                 | Spec Count               | Status  |
| ------------------------ | --------------------- | ------------------------ | ------- |
| US-ACCOUNT-AVATAR-UPLOAD | Account Avatar Upload | 10 @spec + 1 @regression | Covered |
| **Total**                |                       | **11 tests**             |         |

---

## Error envelope

The route's errors carry the `ErrorResponse` envelope (`success`, `message`, `code`) that `US-API-ERROR-RESPONSE-CONTRACT` specifies; `API-ERRORS-019` in `specs/api/error-response-contract.spec.ts` pins the 400 for bytes that are not a decodable image.

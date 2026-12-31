# US-ADMIN-DASHBOARD-ACCEPT-INVITATION: An invited operator accepts on a page inside the console

> **Feature Area**: Native Admin Dashboard — Foundations (operator onboarding)
> **Schemas**:
>
> - `src/domain/models/app/pages/invitation.ts` — `page.invitation` and the `$invitation.*` references
> - `src/domain/models/app/pages/invitation-link-service.ts` — which page an invitation link opens
>
> **Config**: the console's invitation page (`/accept-invitation` under the mount), declared by the console's configuration
> **E2E Specs**: `specs/admin/dashboard/accept-invitation.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

An operator who invites a colleague from the console sends a link to a page the operator's app may not have. The console therefore declares its own invitation page:

1. **The page is public at its own address.** An invitee has no session by definition. A console page declaring `invitation` is reachable signed-out at exactly its path — exact-match, like the sign-in and recovery pages — while every other console path keeps its anonymous 404 (S1).
2. **The link goes there.** When the operator's app declares no invitation page and the console is mounted, an invitation link opens the console's page under the mount (`/_admin/accept-invitation?token=…`). An app that declares its own invitation page keeps its links there; with neither, the platform's built-in page answers.
3. **The page names the operator's app.** On the mount, `$invitation.workspace` prints the operator app's display name — the app being joined — never the console's own preset name.

## US-ADMIN-DASHBOARD-ACCEPT-INVITATION: Accept an operator invitation on a page inside the console

**As a** person invited to help run a Sovrium app,
**I want to** open my invitation link and land on a page that says who invited me, to which app, and for which address,
**so that** I can accept with confidence instead of guessing whether the link is genuine.

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                                                                                                                                                                                                                    | Status |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| ADMIN-DASHBOARD-ACCEPT-INVITATION-001        | An invitee opening the emailed link lands signed-out on the console invitation page, while the console root stays 404 to them                                                                                                                                                                                                                                                                                | ✅     |
| ADMIN-DASHBOARD-ACCEPT-INVITATION-002        | The console invitation page names the inviter, the operator app display name and the invitee own address                                                                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-DASHBOARD-ACCEPT-INVITATION-003        | An operator app declaring its own invitation page keeps the emailed link on that page                                                                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-DASHBOARD-ACCEPT-INVITATION-004        | On an app whose email-and-password strategy sets `minPasswordLength: 12`, the console invitation page states "At least 12 characters" under the password the invitee chooses, never the default "At least 8 characters"                                                                                                                                                                                      | ✅     |
| ADMIN-DASHBOARD-ACCEPT-INVITATION-005        | An invitee whose role cannot open the console is signed in and sent to the operator app after accepting — its landing path, else its home page — never to a console 404, while an administrator invitee lands on the console Overview                                                                                                                                                                        | ✅     |
| ADMIN-DASHBOARD-ACCEPT-INVITATION-006        | On an operator app declaring `auth.landingPath`, an invitee whose role cannot open the console lands on that path after accepting, signed in, rather than on the home page                                                                                                                                                                                                                                   | ✅     |
| ADMIN-DASHBOARD-ACCEPT-INVITATION-007        | The invitation page tells each invitee where joining takes them: a member reads "Join Atelier Dupont" — the operator app by its display name — and "After you join, you land in Atelier Dupont. The console is for admins."; an administrator, or an invitee whose role reaches the console under another name such as admin-viewer, reads "Join the console" and "After you join, you land in the console." | ✅     |
| ADMIN-DASHBOARD-ACCEPT-INVITATION-008        | On an app that routes roles from `auth.landingPath`, an invitee whose role declares a `defaultLanding` lands on that page after accepting — the role's own landing, reached through the landing path — never on the console                                                                                                                                                                                  | ✅     |
| ADMIN-DASHBOARD-ACCEPT-INVITATION-REGRESSION | An operator invites a colleague, who opens the link signed-out and reads who invited them to which app, while the console stays closed to them                                                                                                                                                                                                                                                               | ✅     |

### Implementation References

- **Public paths**: the console mount's exact-match set of signed-out paths (`mount.publicPaths`), widened by each mounted page declaring `invitation`
- **Link target**: `src/domain/models/app/pages/invitation-link-service.ts` (`invitationLinkTarget`, `buildInvitationLink`) and the invitation email handler
- **Workspace name**: `src/presentation/render/resolve/invitation-resolver.ts` — `$invitation.workspace` from the hosting app on a mount
- **Facts**: `src/infrastructure/auth/better-auth/invitation-page-reader.ts`

## Where a person who joins lands (DEC-785)

Every console page answers 404 to a member or a viewer (ADR-022 D4), but an invitation may carry any role. The console invitation page therefore serves every role — it names the inviter and the app, which is what makes the link trustworthy — and a person whose role cannot open the console is sent to the operator's app after accepting: `auth.landingPath` (or the role's landing) when the app declares one, else its root (`-005`, `-006`). Their profile and data rights are in the app (`/api/account/export`, `/api/account/delete`, and the app's own account page). There is no member area in `/_admin`.

An administrator who accepts lands on `/_admin`. The copy tells the two apart (`-007`).

## Out of scope

- Accepting, declining and setting a password on the page: the `auth` action's accept and decline methods (`US-AUTH-INVITATION-LIFECYCLE`).
- Issuing, resending and revoking invitations from the console's Users page (`US-ADMIN-DASHBOARD-AUTH-ENDUSERS`).

## Dependencies

- **`US-ADMIN-DASHBOARD-PASSWORD-RESET`** — another exact-match public console page.
- **`US-ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT`** — the mount the page ships inside.

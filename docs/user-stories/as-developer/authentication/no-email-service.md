# An App That Cannot Send Emails Says So

> **Feature Area**: Authentication - what an app says when no email leaves
> **Source**: `src/infrastructure/auth/better-auth/email-handlers.ts` (whether a mail was taken); `src/presentation/api/auth/admin-invitation-routes.ts`, `admin-invitation-lifecycle-routes.ts` (the two answers); `src/presentation/render/elements/auth-form-extras.ts` (the words of an account form)
> **Schema**: `src/domain/models/api/auth/auth.ts`, `src/domain/models/api/admin/invitations/lifecycle.ts`
> **E2E Specs**: `specs/authentication/no-email-service.spec.ts`
> **Origin**: DEC-2167

---

## Overview

An app just made has no mail server. So a person who invites her colleague that day is told that no email left and is given the link to pass on herself, and nobody is told to check an email that was never sent.

An app says an email left when a mail server took it, and not before. When none did, it says so, and gives what replaces the email where the reader may have it: an administrator receives the invitation's link, to pass on by any other way.

---

## US-AUTH-NO-EMAIL-SERVICE: Told the Truth When No Email Can Leave

**As a** person setting up an app that has no mail server yet,
**I want to** be told when an email could not leave, and given the link instead,
**so that** my colleague gets in today and nobody waits for a message that will never arrive.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                                            | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-AUTH-NO-EMAIL-SERVICE-001        | With no mail server, an administrator's invitation answers `invitationSent: false` with the invitation's `link`, which nothing may cache; the link opens the invitation and lets the person choose a password                        | ✅     |
| API-AUTH-NO-EMAIL-SERVICE-002        | With a mail server that refuses the message, the answer is the same: not sent, and the link                                                                                                                                          | ✅     |
| API-AUTH-NO-EMAIL-SERVICE-003        | With a mail server that takes it, the answer is `invitationSent: true` and carries no link, and neither does the list of pending invitations, in either case                                                                         | ✅     |
| API-AUTH-NO-EMAIL-SERVICE-004        | Sending an invitation again answers `mailed: false` with the link when no email left, and `mailed: true` without it when one did                                                                                                     | ✅     |
| API-AUTH-NO-EMAIL-SERVICE-005        | A person who may invite but is not an administrator is told no email left, and receives no link                                                                                                                                      | ✅     |
| API-AUTH-NO-EMAIL-SERVICE-006        | On the People page, inviting with no mail server neither promises an email nor says the invitation was sent: a line that stays on the page says no email could leave, and gives the link to pass on, in the administrator's language | ✅     |
| API-AUTH-NO-EMAIL-SERVICE-007        | On an app with no mail server, the form that asks for a password reset says that this app cannot send emails and whom to ask, the same for an address it knows and one it does not, and never that a link was sent                   | ✅     |
| API-AUTH-NO-EMAIL-SERVICE-008        | The form that asks for a sign-in link says the same                                                                                                                                                                                  | ✅     |
| API-AUTH-NO-EMAIL-SERVICE-009        | A sign-up that must be confirmed by email says the confirmation could not be sent and whom to ask, not to check one's email                                                                                                          | ✅     |
| API-AUTH-NO-EMAIL-SERVICE-010        | A form that can be saved for later, by a link sent by email, does not offer it on an app with no mail server                                                                                                                         | ✅     |
| API-AUTH-NO-EMAIL-SERVICE-REGRESSION | The person who set the app up invites her colleague with no mail server and passes the link on; the colleague gets in; on the public pages nobody is told to check their email                                                       | ✅     |

### What a person reads

| Where                      | English                                                                                                                        | French                                                                                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| People page, no email left | No email could be sent to paul@example.com. Pass this link on: https://…                                                       | Aucun e-mail n’a pu partir vers paul@example.com. Voici le lien à transmettre : https://…                                                               |
| People page, email taken   | Invitation sent to paul@example.com.                                                                                           | Invitation envoyée à paul@example.com.                                                                                                                  |
| Password reset             | This app cannot send emails yet, so no link was sent. The person who runs it can set a new password.                           | Cette application ne peut pas encore envoyer d’e-mails : aucun lien n’est parti. La personne qui la gère peut définir un nouveau mot de passe.          |
| Sign-in link               | This app cannot send emails yet, so no link was sent. The person who runs it can help.                                         | Cette application ne peut pas encore envoyer d’e-mails : aucun lien n’est parti. La personne qui la gère peut aider.                                    |
| Sign-up to confirm         | This app cannot send emails yet, so the link that finishes creating the account was not sent. The person who runs it can help. | Cette application ne peut pas encore envoyer d’e-mails : le lien qui termine la création du compte n’est pas parti. La personne qui la gère peut aider. |

### Rules

- **Taken, not configured.** An invitation is "sent" when the mail server accepted it. A server that is set up and refuses counts as no email.
- **The link goes to an administrator only.** She may already set any account's password, so it opens nothing she could not. Someone who may invite without being an administrator does not receive it: opening it would give her an account under another person's address.
- **The link is said once**, in the answer to the act that made it. It is in no list and no activity entry, and asking again gives it again. **One exception, on purpose**: a server that only its own computer can reach (the desktop app runs one) writes the whole message no email carried, link included, in its own output, because the person reading it is the one who is stuck. Any other server writes one line without the link.
- **The public forms know only whether the app has a mail server.** They say the same words whatever the address, so they still reveal nothing about who has an account. A server that refuses one message is not told to a visitor; it is in the server's log.
- **An author's own success words are set aside** on an account form of an app with no mail server: they were written for the day an email leaves.
- **The answer gives a sentence ready to show** (`notice`), in the administrator's language, so a page shows one line whatever happened.
- **Mail set up later changes nothing else**: the same screens say "sent" again from the next start.

### Implementation References

- **Decision**: DEC-2167, which amends the rule of [Invitation Lifecycle](./invitation-lifecycle.md) that an invitation's token is in no answer.
- **Whether an email was taken**: `src/infrastructure/auth/better-auth/email-handlers.ts`
- **The two answers**: `src/presentation/api/auth/admin-invitation-routes.ts`, `src/presentation/api/auth/admin-invitation-lifecycle-routes.ts`; their wire schemas in `src/domain/models/api/auth/auth.ts` and `src/domain/models/api/admin/invitations/lifecycle.ts`
- **The words of the account forms**: `src/presentation/render/elements/auth-form-extras.ts`, `src/domain/models/app/languages/interpreter-ui-strings-surfaces.ts`
- **Save for later**: `src/presentation/render/forms/form-save-for-later-labels.ts`
- **The People page**: `src/admin/config/pages/data/dashboard-data-users.page.json`
- **E2E Spec**: `specs/authentication/no-email-service.spec.ts`

### What this story does not cover

A signature that asks for a code sent by email, the confirmation of a changed address, an organisation's address to confirm, and the `email/send` step of an automation, which counts as done when the message was only written to the server's log (DEC-2167).

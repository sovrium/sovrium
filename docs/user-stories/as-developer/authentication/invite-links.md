# Invite Links

> **Feature Area**: Authentication: Invitations and roles
> **Schema**: `src/domain/models/app/auth/invite-links.ts` (`AuthInviteLinksSchema`), `src/domain/models/api/auth/invite-links/`
> **API Routes**: `POST /api/auth/invite-links`, `GET /api/auth/invite-links`, `DELETE /api/auth/invite-links/{id}`, `GET /invite/{secret}`, `POST /invite/{secret}`
> **E2E Specs**: `specs/authentication/invite-links.spec.ts`
> **Decision**: DEC-1474, amended by DEC-1487; DEC-2107 (names the route does not know)

---

## US-AUTH-INVITE-LINKS: Share one link that lets people ask for an invitation with a role

**As a** developer of an app whose team brings people in by the dozen,
**I want to** let the people I choose create a link with a role and an expiry, that anyone holding it can use to get an invitation to her own address,
**so that** a cohort can join from one message, without an administrator typing each address, and without the link becoming a way in on its own.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  roles:
    - name: manager
      level: 60
  inviteLinks:
    roles: [member, viewer] # what a link may grant; never an administrator or guest role
    creators: [admin, manager] # default: every administrator role
    maxLifetime: 30d # default 7d, at most 90d
```

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                                                                              | Status |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-INVITE-LINKS-001        | The server refuses to start, naming the key and the role, when invite links may grant an administrator role, the guest role of an anonymous strategy, or a role the app does not declare                                                                                               | ✅     |
| API-AUTH-INVITE-LINKS-002        | An administrator creates a link and is answered 201 with its address on the app's origin; the list of links never holds that address, and neither does any answer after it                                                                                                             | ✅     |
| API-AUTH-INVITE-LINKS-003        | Opening a link shows a page with the app's name, the role's label, an address field and a "Send me an invitation" button, served with `no-store` and `no-referrer`, and writes nothing                                                                                                 | ✅     |
| API-AUTH-INVITE-LINKS-004        | Sending an address from the page answers 202; the address receives an invitation with the link's role, and accepting it makes an account with that role, counts one use, and records the use in the audit log under the new account                                                    | ✅     |
| API-AUTH-INVITE-LINKS-005        | The answer to sending an address is the same whether the address has an account, has none, or was already invited from the link; an address that has an account receives a sign-in reminder and no invitation                                                                          | ✅     |
| API-AUTH-INVITE-LINKS-006        | A link that is unknown, expired or revoked shows the same "no longer valid" page with 404, and sending an address to it gets the same 404 with nothing sent                                                                                                                            | ✅     |
| API-AUTH-INVITE-LINKS-007        | A link limited to one use sends invitations to two addresses; the first acceptance makes an account, and the second is refused with the invalid-invitation answer and makes none                                                                                                       | ✅     |
| API-AUTH-INVITE-LINKS-008        | An address outside the link's email domains is refused with 400 before anything is sent                                                                                                                                                                                                | ✅     |
| API-AUTH-INVITE-LINKS-009        | Only creators make links: a member is answered 404; a manager asking for a role above her own level, or one the configuration does not list, is refused with 400; a read-only API key is answered 404                                                                                  | ✅     |
| API-AUTH-INVITE-LINKS-010        | An invitation sent through a link that is revoked before it is accepted can no longer be accepted                                                                                                                                                                                      | ✅     |
| API-AUTH-INVITE-LINKS-011        | Creating and revoking a link are recorded in the audit log under the person who acted with the role, and no audit entry holds the link's address or a typed address                                                                                                                    | ✅     |
| API-AUTH-INVITE-LINKS-012        | The 11th address sent through links from one client address within an hour is refused with 429 and sends nothing                                                                                                                                                                       | ✅     |
| API-AUTH-INVITE-LINKS-013        | An app without invite links answers 404 to the link routes and pages                                                                                                                                                                                                                   | ✅     |
| API-AUTH-INVITE-LINKS-014        | An address whose account was made by a mailed link, asked through a scoped manager's link, receives a sign-in reminder and nothing else, no invitation and no grant; a new address's invitation carries no grant until it is accepted, and accepting it passes the manager's grants on | ✅     |
| API-AUTH-INVITE-LINKS-015        | Sending an address gets the same status, body and headers for a new address, an address with an account and a banned address, and the banned address receives nothing                                                                                                                  | ✅     |
| API-AUTH-INVITE-LINKS-016        | In an app whose default language is French, the sign-in reminder an address with an account receives is written in French                                                                                                                                                              | ✅     |
| API-AUTH-INVITE-LINKS-017        | A link whose creator is moved to a role below the role it grants is answered as a dead link, and the invitation it sent before can no longer be accepted                                                                                                                               | ✅     |
| API-AUTH-INVITE-LINKS-018        | A link asked for with a limit the route does not know (`maxUse`, `expires_in`, `allowedDomains`) is refused with 400 saying which name and no link is made; the number of uses, the lifetime and the email domains it has are kept                                                     | ✅     |
| API-AUTH-INVITE-LINKS-REGRESSION | A manager shares a link, two people join through it with its role, and a dead link reveals nothing                                                                                                                                                                                     | ✅     |

### Behaviour

- **A link grants one role** from the configured list, at or below its creator's level, until its expiry, its revocation, or its number of uses.
- **The link only asks for an invitation**: the invitation goes to the person's own address and is accepted like any invitation, and the link is judged again at acceptance, against its creator's level of that moment.
- **A link is asked for in names the route has**: `role`, `expiresIn`, `maxUses` and `allowedEmailDomains`. Any other name answers 400 `VALIDATION_ERROR`, says which, and makes no link: whoever holds a link cannot see the limit its creator meant.
- **A link never changes an existing account**: an address that has one receives a reminder to sign in, in the app's default language, and nothing else; only an account still waiting on this link's own invitation is sent it again.
- **A creator's scope grants pass on at acceptance**, never with the invitation.
- **The answer does not wait for the work**: the link, the address and the hourly counts are judged first; the lookup and the mail run after the answer, which is the same whatever the address.
- **Uses are counted at acceptance**, by compare-and-set, so nobody spends a link by typing addresses and the last use goes to one person.
- **The secret is shown once**, at creation, stored only as a keyed hash, and never answered again.
- **A dead link reveals nothing**: unknown, expired and revoked look the same.
- **Not here**: managing links in the read-only operator console; a link that changes an existing account's role; a link to one record or page.

#### Unit-level contracts (covered by unit tests, not E2E)

- The invitation a link sends is issued by the same use-case the administrator's invitation route calls, so every invitation rule applies without being restated.
- The link's address is built from the server's configured origin, never from the request's Host header.
- A link's use is counted by compare-and-set on its row, and the acceptance re-reads the link, its role and the configuration before it makes the account.
- The per-address limits read the client address only from the engine's resolver and group IPv6 addresses by their /64.
- Asking reads the address's account by one lookup on the normalised address before anything is issued. For an existing account it calls only the reminder, or, for an account whose pending invitation is remembered as this link's, the re-issue without the scope copy; the issue for a new address copies no grant, and the acceptance copies the creator's grants of that moment once.
- The answer to an ask is produced before the first read of the address's account (a recorded order of calls); the work after it runs on the server's background runner, and a failing step reaches the log with its cause.
- A link's remembered invitations reference the link and are deleted with its row.

### Implementation References

- **Schema**: `src/domain/models/app/auth/invite-links.ts`
- **Wire contracts**: `src/domain/models/api/auth/invite-links/invite-links.ts`
- **Invitations**: the administrator's invitation route of `invitation-lifecycle.md`
- **E2E Spec**: `specs/authentication/invite-links.spec.ts`

# Anonymous Sign-In

> **Feature Area**: Authentication: Strategy Configuration
> **Schema**: `src/domain/models/app/auth/strategies/strategy.ts` (`AnonymousStrategySchema`)
> **API Routes**: `POST /api/auth/sign-in/anonymous`, and the sign-up routes when called from a guest session
> **E2E Specs**: `specs/authentication/anonymous-sign-in.spec.ts`
> **Decision**: DEC-1472, amended by DEC-1487

---

## US-AUTH-ANONYMOUS-SIGN-IN: Let a visitor start as a guest and keep what she made when she signs up

**As a** developer of an app where a visitor should try things before giving an address,
**I want to** let her sign in as a guest, with a role of her own, and turn that guest account into a full account later,
**so that** she can start at once and lose nothing when she decides to stay.

### Configuration

```yaml
auth:
  allowSignUp: true # an upgrade is a sign-up
  strategies:
    - type: emailAndPassword
    - type: anonymous
      role: guest # required: the role a guest account holds
      deleteAfter: 30d # optional, 1d to 365d, default 30d
  roles:
    - name: guest
      level: 5
```

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                                                      | Status |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-ANONYMOUS-001        | The server refuses to start, naming the key and the role, when the guest role is not declared, is an administrator role, is the default role, or is covered by a compulsory second factor, and when the anonymous strategy is the only way in                  | ✅     |
| API-AUTH-ANONYMOUS-002        | A guest sign-in opens a session on a new account that holds the guest role and no address: the session read gives `isAnonymous: true` and a `null` address, and the guest reads what the guest role reads and nothing more                                     | ✅     |
| API-AUTH-ANONYMOUS-003        | A guest sign-in sent with a session already open, a guest's or a member's, is refused with 400 and makes no account                                                                                                                                            | ✅     |
| API-AUTH-ANONYMOUS-004        | The 31st guest sign-in from one client address within an hour is refused with 429 and makes no account                                                                                                                                                         | ✅     |
| API-AUTH-ANONYMOUS-005        | A sign-up with an address and a password from a guest session keeps the same account: its id, and the record the guest made, stay hers; it is no longer a guest, holds the default role, and the upgrade is recorded in the audit log as the account's own act | ✅     |
| API-AUTH-ANONYMOUS-006        | An upgrade with an address that already has an account gets the same status and body a stranger's sign-up with that address gets, and leaves the guest account a guest                                                                                         | ✅     |
| API-AUTH-ANONYMOUS-007        | An upgrade follows every sign-up rule: with sign-up closed it is answered as a closed sign-up is, and an address outside the allowed email domains is refused; in both cases the guest account stays a guest                                                   | ✅     |
| API-AUTH-ANONYMOUS-008        | The guest role is held by guests only: an administrator creating an account with it, changing a member's role to it, or inviting someone with it is refused with 400 naming the role                                                                           | ✅     |
| API-AUTH-ANONYMOUS-009        | A guest session cannot create an API key, turn on two-step verification or make an access request: each answers 404, as a route that does not exist                                                                                                            | ✅     |
| API-AUTH-ANONYMOUS-010        | No mail reaches a guest account: a password reset or a sign-in link asked for the internal value the store keeps in its address column answers as for an unknown address and sends nothing, and the administrator's list shows the guest with no address       | ✅     |
| API-AUTH-ANONYMOUS-011        | A guest account nobody has used for longer than `deleteAfter` is deleted at the next retention sweep with the record it made, recorded once with the number deleted, while an upgraded account of the same age is kept                                         | ✅     |
| API-AUTH-ANONYMOUS-012        | An app that does not declare the anonymous strategy answers 404 to a guest sign-in                                                                                                                                                                             | ✅     |
| API-AUTH-ANONYMOUS-013        | The upgrade checks the new password against the breach list before anything changes: a breached password is refused with `PASSWORD_BREACHED` and the account stays a guest                                                                                     | ✅     |
| API-AUTH-ANONYMOUS-014        | An administrator impersonating a guest account is refused with 400 `CANNOT_IMPERSONATE_GUEST` and no session opens, while impersonating a member still works                                                                                                   | ✅     |
| API-AUTH-ANONYMOUS-015        | An administrator's directory search for the placeholder domain lists no guest account, while a search by the name Guest still lists them, with no address                                                                                                      | ✅     |
| API-AUTH-ANONYMOUS-REGRESSION | A visitor starts as a guest, makes a record, signs up and keeps it, and the guest rules hold on the way                                                                                                                                                        | ✅     |

### Behaviour

- **A guest account** holds the strategy's role, the name "Guest" and no address. Every reader of an account reads its address as empty: answers, exports, pages, automations and events; no search matches it by address.
- **A guest cannot be impersonated**, and reaches only the session, sign-out, her name and image, and the sign-up and sign-in roads; everything else answers 404 to her, phone routes included.
- **The guest role is the guests' alone**: no administrator, invitation, invite link, access request, SCIM client, automation or seed may give it.
- **The upgrade is a sign-up** made from the guest session, and keeps the same account. Every sign-up rule applies before anything changes.
- **An existing account is never merged into**: an upgrade with a taken address is answered as any sign-up with that address, and a social sign-in into an existing account leaves the guest account to its retention.
- **Retention**: a guest account is deleted, with what it made, once nobody has used it for `deleteAfter`.
- **Limits**: at most 30 guest sign-ins an hour from one client address. There is no instance-wide limit, which anyone could spend.

#### Unit-level contracts (covered by unit tests, not E2E)

- Every road that sets a role is enumerated (an administrator's create and set-role, an invitation, an invite link, an access request, SCIM, the `auth/createUser` automation action, `sovrium seed`, configured accounts), and each refuses the guest role; a new road fails the census until classified.
- Every road that sends mail to an account is enumerated, and each skips an account without an address; the engine's placeholder never matches `allowedEmailDomains` and is never linked to another account.
- The guest sign-in path is mounted on the per-address sign-in limiter and reads the client address only from the engine's resolver.
- The retention sweep deletes a guest account through the same erasure every account erasure uses.
- Every reader of an account's address goes through one domain function that reads the placeholder as no address; a census lists the readers (the auth library's user answers, the user mappers, pages, CSV exports, realtime payloads, mail roads, auth-event trigger data, the account an automation acts as, security events, the directory searches) and fails on one added without it.
- The guest fence is an allow-list: a census loads every plugin the app can load and fails on an endpoint not classified as allowed or fenced for a guest.
- The upgrade judges the guest session with the session limits, claims the account by compare-and-set on `is_anonymous`, and ends the account's other sessions.
- The retention sweep pages through due guests in SQL by id, 500 at a time; its pass at start runs in the background; its deletion re-checks `is_anonymous` in its own write.
- A single sign-on `roleMapping` naming the guest role refuses to start; the roads census fails on a road added unclassified.
- Every check that reads organization membership treats a guest, who has none, as having no access.

### Implementation References

- **Schema**: `src/domain/models/app/auth/strategies/strategy.ts` (`AnonymousStrategySchema`)
- **Sign-up rules the upgrade follows**: `email-password-auth/` and `registration-control.md`
- **Session limits**: `session-management.md`
- **E2E Spec**: `specs/authentication/anonymous-sign-in.spec.ts`

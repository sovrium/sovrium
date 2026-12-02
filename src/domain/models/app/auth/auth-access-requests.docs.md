# Access Requests & Invite Links

> Letting people ask an administrator for an invitation or a role, and sharing one link that brings people in by the dozen.

A person who cannot invite or change roles can ask an admin to. `auth.accessRequests` names what may be asked for.

```yaml
auth:
  accessRequests:
    roles: [viewer, member] # what a request may ask for
    kinds: [invite, role] # default: both
    requesters: [member] # default: every role that does not decide
    approvers: [admin] # default: every administrator role
```

An `invite` request asks for an address to be invited with one of `roles`. A `role` request asks for the person to hold one of `roles`.

## Asking and deciding

```http
POST /api/auth/access-requests
Content-Type: application/json

{ "kind": "role", "role": "member", "note": "I now run the Lyon office." }
```

| Method   | Path                                    | Does                                                                        |
| -------- | --------------------------------------- | --------------------------------------------------------------------------- |
| `POST`   | `/api/auth/access-requests`             | Asks, with `{ kind, role, email?, note? }`, and answers `202` with its `id` |
| `GET`    | `/api/auth/access-requests`             | Lists every pending request for an approver, her own for anyone else        |
| `DELETE` | `/api/auth/access-requests/:id`         | Withdraws one's own pending request                                         |
| `POST`   | `/api/auth/access-requests/:id/approve` | Approves (an approver only)                                                 |
| `POST`   | `/api/auth/access-requests/:id/decline` | Declines (an approver only)                                                 |

Each approver gets an email with Approve and Decline links that work for her alone. The links open a page whose button decides. The asker is emailed the outcome.

An approved `invite` request sends the usual invitation. **For an address that already has an account, it sends nothing and tells nobody**, so a request never reveals who has an account.

:::details When a request is refused or stays pending

- A requested role that is an administrator role, an approver role that is not one, or a role that both asks and decides stops the server at start, naming the role.
- The first decision wins. A later one answers `409`.
- Nobody decides her own request. Deciding needs an approver role, an allowed network, and two-step verification where the app requires it.
- A refused invitation (an address outside the allowed domains, say) or role change (`409` for the last admin, `503`) leaves the request pending, and the approver is told why.
- A request interrupted by a server stop is pending again ten minutes later.
- A request expires after 30 days. A person holds at most 20 pending requests. The note is at most 500 characters, and requests naming one address are limited per hour.
- Asking, withdrawing and deciding need a signed-in session. An API key may only list, and an admin acting as someone may neither ask nor decide.

:::

:::details Where requests are recorded

- The operator console does not list requests: approvers decide from the email or the API.
- The audit log records each request, decision, withdrawal and expiry, without the address or the note.
- A closed request's address and note are erased at once.
- A person's pending requests are in her data export, and are deleted with her account.

:::

## Invite links

One shared link lets many people ask for an invitation. `auth.inviteLinks` sets the policy; the API makes the links.

```yaml
auth:
  inviteLinks:
    roles: [member, viewer] # what a link may grant
    creators: [admin, manager] # default: every administrator role
    maxLifetime: 30d # default 7d, at most 90d
```

| Method   | Path                         | Does                                                                                                                        |
| -------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `POST`   | `/api/auth/invite-links`     | Creates a link with `{ role, expiresIn?, maxUses?, allowedEmailDomains? }`, and answers `201` with the link and its address |
| `GET`    | `/api/auth/invite-links`     | Lists the live links a creator made, and every live link to an administrator, never with their address                      |
| `DELETE` | `/api/auth/invite-links/:id` | Revokes a link: its creator or an administrator                                                                             |
| `GET`    | `/invite/<secret>`           | The link's page: the app, the role, an address field and a "Send me an invitation" button                                   |
| `POST`   | `/invite/<secret>`           | Asks for an invitation to `{ email }`, and answers `202` whatever the address                                               |

```http
POST /api/auth/invite-links
Content-Type: application/json

{ "role": "member", "expiresIn": "14d", "maxUses": 40, "allowedEmailDomains": ["atelier-marceau.fr"] }
```

The answer shows the link's address once. Store it then: nothing returns it later.

A link grants one role, at or below its creator's level. It works until it expires (`expiresIn`, such as `14d`, at most `maxLifetime`), is revoked, or has made `maxUses` accounts (1 to 1000). `allowedEmailDomains` narrows it, inside the app's own allowed domains.

**Anyone who holds a live link can ask for an invitation.** Share it where you would share the role.

:::details How a link is used and when it stops

- The link only sends an invitation to the typed address, which the person must open. Every invitation rule applies.
- An address that already has an account gets a reminder to sign in, and nothing changes. The answer is the same for every address.
- Uses count when accounts are made, so typing addresses cannot use a link up. The link is checked again when an invitation is accepted.
- A link stops working once its creator no longer holds a role at or above the role it grants.
- A non-admin creator passes on her scope grants, read when the invitation is accepted.
- Unknown, expired, revoked and used-up links all show "This invite link is no longer valid." with `404`.
- One client address may send 10 addresses through links an hour, and one address may go through one link 3 times an hour. Past that: `429`, nothing sent. A creator holds at most 50 live links.

:::

:::details When a link setting is refused

- A link role that is an administrator role, or the guest role of an anonymous strategy, stops the server at start. So does a role that does not exist.
- Creating, listing and revoking need a signed-in session. An API key may only list.
- The operator console does not list links. The audit log records creation, revocation and each account made, never an address.
- An expired or revoked link is deleted 30 days later. A creator's links are deleted with her account.

:::

## Configuration

<!-- sovrium:options AuthAccessRequestsSchema -->

<!-- sovrium:options AuthInviteLinksSchema -->

## Related reading

- **Invitations**: the invitation a request or a link sends.

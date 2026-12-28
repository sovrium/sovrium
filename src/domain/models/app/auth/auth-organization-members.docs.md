# Organization Members

> The owner of an organisation invites people to it by email, chooses who is an owner and who is a member, and removes them.

Use when the person asks: "let my customers invite their own colleagues", "the owner removes someone who left", "who can change the owner of a customer's space?", "at most ten people per customer".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  allowSignUp: false # an invited person still joins
  organizations: { creation: staff }
  emailTemplates: # optional: the engine has its own
    invitation:
      subject: '$inviterName invited you to join $organizationName'
      text: |
        $inviterName invited you to join $organizationName.
        Accept: $url
```

Every app with `organizations` has these two roles. The **Organization People** component is a page for all of this.

- An `owner` renames the organisation, invites, reads and cancels invitations, changes a role and removes a person. There may be several.
- A `member` reads who belongs to it, and leaves it.

## The routes

- `GET /api/organizations/<id>/members?limit=&offset=`: its people, owners first. `limit` is 1 to 100, 50 when left out.
- `PATCH /api/organizations/<id>/members/<member id>` with `{ "role": "owner" }`: change a role, to `owner` or `member`.
- `DELETE /api/organizations/<id>/members/<member id>`: remove a person.
- `POST /api/organizations/<id>/leave`: leave it.
- `POST /api/organizations/<id>/invitations` with `{ "email": "lea@example.com", "role": "member" }`: invite.
- `GET /api/organizations/<id>/invitations`: the invitations still waiting.
- `DELETE /api/organizations/<id>/invitations/<invitation id>`: cancel one.
- `POST /api/organizations/invitations/<invitation id>/accept`: join, signed in with the address invited, which must be verified.

The link in the message opens `/join-organization`, where a person with no account chooses a password, and a person with one signs in and accepts (**Organization Invitation Page**).

## Constraints

- An organisation always keeps an owner. The last one who leaves, is removed or becomes a member gets `409`: name another owner first.
- When its owner is gone, an administrator of the app names another with the same `PATCH`. The audit log records it. An administrator who does not belong to the organisation can neither read its people nor invite.
- An act a member may not do answers `404`, as to somebody outside it. So do all these routes to an API key.
- An invitation works once, for the address it was sent to, for 72 hours unless `auth.invitationTokenExpiry` says otherwise. Used, cancelled, out of date or opened by somebody else, it answers `404`.
- Inviting an address again replaces the invitation it had.
- Inviting never says whether an address has an account. Somebody already in the organisation answers `409`.
- A role of the app, such as `admin`, or an address outside `auth.allowedEmailDomains` answers `400`.
- A removed person has no access from her next request, on every device, and a page left open receives no further update. Her API keys and connected clients there end too.
- A removed person who belongs to other organisations works in none of them until she chooses one with `POST /api/organizations/active`.
- `AUTH_PEOPLE_PER_ORGANIZATION` (unset: no limit) is the most people one may have. Once full, inviting answers `409` and an invitation sent before answers `404`. Invitations still waiting do not count. Any value but a whole number above zero stops the app from starting.
- One address receives at most 5 such messages in a short time, and one owner sends at most 30; then `429`.

## Prove it live

Signed in as an owner, invite `lea@example.com`: the answer is `201`, and the message names you and the organisation. Accept it, then `GET /api/organizations/<id>/members` lists her with the role you chose.

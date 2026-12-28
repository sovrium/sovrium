# Access Requests & Invite Links

> Letting people ask an administrator to invite someone or to give them a role, decided from an email or the API.

Use when the person asks: "members can request access for a colleague", "ask the admin for a higher role", "approve access requests by email".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  accessRequests:
    roles: [viewer, member] # what a request may ask for
    kinds: [invite, role] # default: both
    requesters: [member] # default: every role that does not decide
    approvers: [admin] # default: every administrator role
```

An `invite` request asks for an address to be invited with one of `roles`; a `role` request asks for the person to hold one of them. The endpoints, under `/api/auth/access-requests`: `POST` asks with `{ kind, role, email?, note? }` (for example `{ "kind": "role", "role": "member", "note": "I now run the Lyon office." }`) and answers `202` with its `id`; `GET` lists every pending request for an approver, her own for anyone else; `DELETE /:id` withdraws one's own pending request; `POST /:id/approve` and `POST /:id/decline` decide (an approver only). Each approver gets an email with Approve and Decline links that work for her alone; they open a page whose button decides. The asker is emailed the outcome. A shared link that brings many people in is on **Invite Links**.

## Constraints

- An approved `invite` request sends the usual invitation. For an address that already has an account, it sends nothing and tells nobody, so a request never reveals who has an account.
- A requested role that is an administrator role, an approver role that is not one, or a role that both asks and decides stops the server at start, naming the role.
- The first decision wins. A later one answers `409`.
- Nobody decides her own request. Deciding needs an approver role, an allowed network, and two-step verification where the app requires it.
- A refused invitation (an address outside the allowed domains, say) or role change (`409` for the last admin, `503`) leaves the request pending, and the approver is told why.
- A request interrupted by a server stop is pending again ten minutes later.
- A request expires after 30 days. A person holds at most 20 pending requests. The note is at most 500 characters, and requests naming one address are limited per hour.
- With `auth.passkeys.requireForAdmin` on, an approver sees and decides other people's requests in a session opened with a passkey. A password session and an API key list her own only, and deciding answers `404`. The emailed links work as before.
- Asking, withdrawing and deciding need a signed-in session. An API key may only list, and an admin acting as someone may neither ask nor decide.

## Constraints on records

- The operator console does not list requests: approvers decide from the email or the API.
- The audit log records each request, decision, withdrawal and expiry, without the address or the note.
- A closed request's address and note are erased at once.
- A person's pending requests are in her data export, and are deleted with her account.

## Prove it live

As a member, `POST /api/auth/access-requests` with `{ "kind": "role", "role": "member" }` answers `202`; the admin's inbox gets Approve and Decline links, and approving changes the role.

## Configuration

<!-- sovrium:options AuthAccessRequestsSchema -->

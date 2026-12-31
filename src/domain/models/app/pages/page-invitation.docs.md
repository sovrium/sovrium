# Invitation Pages

> A page that reads the invitation in its address with `invitation: {}` and shows the pending, expired and invalid screens.

Use when the person asks: "make the invitation page say who invited me", "show a message when the invitation expired", "a custom page for accepting invitations".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
pages:
  - name: join
    path: /join
    invitation: {} # reads ?token= from the address
    components:
      - type: text
        content: '$invitation.inviter.name invited you to $invitation.workspace, until $invitation.expiresAt.'
        visibility: { condition: { field: $invitation.status, operator: eq, value: pending } } # also expired, invalid
```

## Constraints

- The token is read from `?token=`, or from the key `invitation.param` names.
- References: `$invitation.inviter.name`, `.inviter.image`, `.email`, `.role`, `.role.isAdminTier`, `.workspace`, `.expiresAt` (with `.relative` and `.iso`), `.accountExists` and `.status`.
- Condition on `$invitation.role.isAdminTier`, not on `role: admin`: it is true for every role that lands in the operator console.
- Invitation emails link to the first page declaring `invitation` whose path has no `:segment`, else to `/accept-invitation`.
- An invalid token (unknown, accepted or revoked) empties every other reference, so the page never reveals whether it existed.
- The `acceptInvitation` and `declineInvitation` forms are left out unless the status is `pending`.
- Every value prints as text, even inside HTML, and never fills an analytics `initScript` or a `customElements` body.

## Prove it live

Open the link of a fresh invitation email: `/join?token=…` names the inviter; after it is accepted, the same link shows the invalid screen.

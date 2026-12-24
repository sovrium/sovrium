# Account Forms

> A form with an `auth` action signs the reader in or out, or manages her two-step codes, invitations, API keys, sessions, passkeys and members' roles.

Use when the person asks: "add a Sign out button", "a page to turn on two-step verification", "let people create API keys", "let admins change someone's role".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }], apiKeys: true }
pages:
  - name: account
    path: /account
    components:
      - type: form
        action: { type: auth, method: logout, submitLabel: Sign out } # draws only its button
      - type: form
        action: { type: auth, method: createApiKey, submitLabel: Create a key }
```

## Constraints

- Second factor: `verifyTwoFactor` (`factor: totp` or `backupCode`), `enableTwoFactor`, `disableTwoFactor`, `regenerateBackupCodes`. `onTwoFactor.navigate` on a `login` form sends a two-step account to a code page.
- Invitations: `acceptInvitation`, `declineInvitation`, `resendInvitation`, `revokeInvitation`.
- Credentials: `createApiKey`, `revokeApiKey`, `revokeOtherSessions`, `revokeSession`, `renamePasskey`, `removePasskey`.
- Roles: `setRole`, for readers who may administer accounts.
- `target: $record.id` names the item a method acts on. `submitVariant` weighs a lesser form (`outline`, `ghost`). `credentialError` on `login` answers a refused password with a next step and a `recovery` link.
- An item not the reader's own, or a member she may not administer, answers as one that does not exist.
- A form on the reader's own account is not drawn for a visitor; one acting on other members needs the power to administer accounts.
- A code page opened with no sign-in waiting, or after ten minutes, shows that the sign-in expired and links to `auth.loginPage`.
- `onTwoFactor.navigate` and `recovery.href` must be paths on this app.

## Prove it live

Signed in, press Sign out on `/account`: the session ends and a reload of a signed-in page redirects to sign-in.

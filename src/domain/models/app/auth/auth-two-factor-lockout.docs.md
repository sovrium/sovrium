# Two-Step Status & Lockout

> A security card that shows whether two-step verification is on, and what happens when codes keep failing.

Use when the person asks: "show an enable or disable 2FA button", "someone is locked out after wrong codes", "unlock a user's two-factor".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: security
    path: /settings/security
    components:
      - type: card
        children:
          - type: form
            visibility:
              {
                when: authenticated,
                condition: { field: $user.twoFactorEnabled, operator: eq, value: true },
              }
            action:
              {
                type: auth,
                method: disableTwoFactor,
                submitLabel: Disable,
                onSuccess: { navigate: /settings/security },
              }
          - type: form
            visibility:
              {
                when: authenticated,
                condition: { field: $user.twoFactorEnabled, operator: eq, value: false },
              }
            action:
              {
                type: auth,
                method: enableTwoFactor,
                submitLabel: Enable,
                onSuccess: { navigate: /settings/security },
              }
```

`$user.twoFactorEnabled` lets the card show the right control to each reader. The condition is judged when the page is served, so each form navigates back to the page to turn the card over.

## Constraints on lockout

- After ten wrong codes in a row for one account, across sign-ins, the second step locks for 15 minutes. Even the right code is refused with `429` and `ACCOUNT_TEMPORARILY_LOCKED`. The account's address gets one email saying so, with no code or link.
- A right code resets the count. The lock clears itself on the next attempt after 15 minutes.
- Each sign-in accepts at most five codes before it must start again. Each client address may send 30 codes a minute.
- The password check is not affected by the lock.
- An administrator clears the lock early without turning two-step off: `POST /api/auth/two-factor/unlock` with `{ "userId": "…" }`.
- The unlock route answers `404` to anyone not an administrator, and for an account with no second step or that does not exist.
- With `auth.passkeys.requireForAdmin` on, the unlock also needs a session opened with a passkey: a password session or an API key gets `404`, and the lock stays.

## Prove it live

Type ten wrong codes: the eleventh attempt, even right, answers `429 ACCOUNT_TEMPORARILY_LOCKED`; after the admin's unlock call, the right code signs in.

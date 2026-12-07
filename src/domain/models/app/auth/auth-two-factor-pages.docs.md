# Two-Step Sign-in Pages

> The pages around two-step verification: the code step after the password, a security card that shows whether it is on, and what happens when codes keep failing.

After a right password, an account with two-step verification still owes a code. Send it to a code page with `onTwoFactor.navigate`, or put the code form on the sign-in page.

```yaml
pages:
  - name: sign-in
    path: /sign-in
    components:
      - type: form
        action:
          type: auth
          method: login
          strategy: email
          onSuccess: { navigate: /apps }
          onTwoFactor: { navigate: /two-step }
  - name: two-step
    path: /two-step
    components:
      - type: form
        action:
          type: auth
          method: verifyTwoFactor
          factor: totp
          onSuccess: { navigate: /apps }
```

An account without two-step signs in at once. Once the code is checked, the reader lands where her sign-in was headed: the way back in the sign-in page's address (`callbackURL`, then `redirect`), exactly as written, fragment included, else the sign-in form's `onSuccess`. The code form's own `onSuccess` is used only when neither names a destination.

A way back naming the sign-in page or this code page is ignored, as if absent.

## The code on the sign-in page

Without `onTwoFactor`, the sign-in form stays put and asks for the code. A `verifyTwoFactor` form on the same page finishes the sign-in, and follows the page's way back ahead of its own `onSuccess`, as the sign-in form does. Rename the message under `sovrium.twoFactor.pendingSignIn`.

```yaml
- type: form
  action:
    type: auth
    method: verifyTwoFactor
    factor: backupCode # a recovery code instead of the app's code
```

A sign-in link cannot open a code page, so it sends the reader to `auth.loginPage` with the sign-in waiting. If you send sign-in links to accounts with two-step on, keep a code form on the sign-in page. Sign-in codes owe a code the same way a password does.

:::details When the code page says the sign-in expired

- A sign-in waits ten minutes for its code. Opened with nothing waiting, the code page shows "Your sign-in has expired" and a "Back to sign in" link to `auth.loginPage`, and no code field. Rename them under `sovrium.twoFactor.attemptExpired` and `sovrium.twoFactor.signInAgain`.
- `onTwoFactor.navigate` must be a path on this app, with no query or fragment. `sovrium validate` refuses another site.
- A device trusted at an earlier code skips the step on every way in while the trust lasts.

:::

## Showing whether it is on

`$user.twoFactorEnabled` lets a security card show the right controls to each reader.

```yaml
- type: card
  children:
    - type: form
      visibility:
        when: authenticated
        condition: { field: $user.twoFactorEnabled, operator: eq, value: true }
      action:
        type: auth
        method: disableTwoFactor
        submitLabel: Disable
        onSuccess: { navigate: /settings/security }
    - type: form
      visibility:
        when: authenticated
        condition: { field: $user.twoFactorEnabled, operator: eq, value: false }
      action:
        type: auth
        method: enableTwoFactor
        submitLabel: Enable
        onSuccess: { navigate: /settings/security }
```

The condition is judged when the page is served, so each form navigates back to the page to turn the card over.

## When codes keep failing

After ten wrong codes in a row for one account, across sign-ins, the second step locks for 15 minutes. Even the right code is refused with `429` and `ACCOUNT_TEMPORARILY_LOCKED`. The account's address gets one email saying so, with no code or link.

An administrator clears the lock early without turning two-step off:

```text
POST /api/auth/two-factor/unlock   { "userId": "…" }
```

:::details Code limits and the unlock route

- A right code resets the count. The lock clears itself on the next attempt after 15 minutes.
- Each sign-in accepts at most five codes before it must start again. Each client address may send 30 codes a minute.
- The password check is not affected by the lock.
- The unlock route answers `404` to anyone not an administrator, and for an account with no second step or that does not exist.

:::

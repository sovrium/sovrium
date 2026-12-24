# Two-Step Sign-in Pages

> The code step after the password: a separate code page or the code on the sign-in page, and where the reader lands.

Use when the person asks: "add a page to enter the 2FA code", "where do people type their authenticator code?", "let them use a recovery code to log in".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: sign-in
    path: /sign-in
    components:
      - type: form
        action:
          {
            type: auth,
            method: login,
            strategy: email,
            onSuccess: { navigate: /apps },
            onTwoFactor: { navigate: /two-step },
          }
  - name: two-step
    path: /two-step
    components:
      - type: form
        action:
          { type: auth, method: verifyTwoFactor, factor: totp, onSuccess: { navigate: /apps } }
      - type: form
        action: { type: auth, method: verifyTwoFactor, factor: backupCode } # a recovery code instead
```

After a right password, an account with two-step verification still owes a code; an account without it signs in at once. Without `onTwoFactor`, the sign-in form stays put and asks for the code; a `verifyTwoFactor` form on the same page finishes the sign-in. Rename that message under `sovrium.twoFactor.pendingSignIn`. Showing whether two-step is on, and lockouts, are on **Two-Step Status & Lockout**.

## Constraints

- Once the code is checked, the reader lands where her sign-in was headed: the way back in the sign-in page's address (`callbackURL`, then `redirect`), exactly as written, fragment included, else the sign-in form's `onSuccess`. The code form's own `onSuccess` is used only when neither names a destination. A code form on the sign-in page follows the same order.
- A way back naming the sign-in page or this code page is ignored, as if absent.
- `onTwoFactor.navigate` must be a path on this app, with no query or fragment. `sovrium validate` refuses another site.
- A sign-in link cannot open a code page, so it sends the reader to `auth.loginPage` with the sign-in waiting. If you send sign-in links to accounts with two-step on, keep a code form on the sign-in page. Sign-in codes owe a code the same way a password does, and so does an address-verification link that signs the person in.
- A sign-in waits ten minutes for its code. Opened with nothing waiting, the code page shows "Your sign-in has expired" and a "Back to sign in" link to `auth.loginPage`, and no code field. Rename them under `sovrium.twoFactor.attemptExpired` and `sovrium.twoFactor.signInAgain`.
- A device trusted at an earlier code skips the step on every way in while the trust lasts.

## Prove it live

Sign in with the password of an account with two-step on: the browser lands on `/two-step`; a right code lands it on `/apps`.

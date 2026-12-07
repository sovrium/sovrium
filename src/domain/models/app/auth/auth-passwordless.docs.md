# Magic Link & Email OTP

> Two ways to sign someone in without a password (a link they click and a code they type), enabled by two different mechanisms.

Sign users in with a link or a code sent to their inbox. The link is a strategy entry. The code is turned on by its email template.

```yaml
auth:
  strategies:
    - type: magicLink
    - type: emailAndPassword # a way in if mail delivery breaks
```

Both need SMTP. Without it the app boots with email off and the mail never leaves, so configure SMTP before you ship either flow.

## Magic link

The user types their email, gets a one-time link, and is signed in by opening it. A link lasts 15 minutes and works once.

```yaml
pages:
  - name: sign-in
    path: /sign-in
    components:
      - type: form
        action: { type: auth, method: login, strategy: magicLink }
```

The form asks only for an email address. Declare the field in `fields` to word it yourself:

```yaml
- type: form
  action: { type: auth, method: login, strategy: magicLink }
  fields:
    - field: email
      label: Your workshop email
      placeholder: name@atelier.example
      description: We send a one-time link, valid for 15 minutes.
```

The mail uses your `magicLink` email template when you supply one.

### Who can get a link

A link for an address with no account creates the account only while sign-up is open. `allowSignUp` on the strategy decides that for links alone and wins over `auth.allowSignUp`.

```yaml
auth:
  strategies:
    - type: magicLink
      allowSignUp: true # newcomers may sign up by link
    - type: emailAndPassword
```

The form gives the same answer, in the same time, whether or not the address has an account.

### After the link is sent

The form shows a confirmation banner: your `onSuccess.toast.message`, or a built-in sentence. A `successPage` replaces the form with a heading and a message instead. `$form.email` prints what the reader typed.

```yaml
- type: form
  action:
    type: auth
    method: login
    strategy: magicLink
    onSuccess:
      type: successPage
      title: Check your inbox
      message: We sent a sign-in link to $form.email.
```

A password-reset request form (`method: resetPassword`) takes the same success page.

### Where the link lands

An opened link goes to the way back the sign-in page was opened with, then to the form's `onSuccess.navigate`, then to `auth.landingPath`, then to `/`.

A link asked for on a page an application's sign-in request opened continues that request instead (see **OAuth Server**). The request is checked again when the link is opened: one altered on the way or past its lifetime is dropped, and the link lands as above. When the account owes its second step, the link stops at the sign-in page with the request kept, and checking the code there continues it.

:::details When a link has expired or was already used

- It brings the reader back to the page she asked for it on, with her way back kept, and that page says the link has expired. Ask for a new link there.

:::

## Email codes

A numeric code works where opening a link would break the flow. Define the `emailOtp` email template and the code flow turns on, beside your declared strategies.

```yaml
auth:
  strategies:
    - type: emailAndPassword
  emailTemplates:
    emailOtp:
      subject: Your sign-in code
      text: 'Your verification code is $otp. It expires shortly.'
```

:::details When a code never arrives or cannot be used

- `type: emailOtp` in `strategies` is a validation error. Define the template instead.
- The code goes into `$otp` only. Any other spelling, such as `$code`, is mailed as written and the sign-in cannot finish.
- With SMTP unset, sign-in mails are never sent and the user waits for nothing. The server logs a warning at start.

:::

## Two-step verification and safety

On an account with two-step verification, a link or a code is only the first step: the user still enters the code from her authenticator app (see **Two-Factor Authentication**). The database keeps only hashes of links and codes, so a copy of it signs nobody in.

A link signs in whichever browser opens it. Tell your users to open only links they asked for.

:::details Limits on mails and codes

- One address gets at most five sign-in links and codes per rate-limit window (`RATE_LIMIT_WINDOW_SECONDS`, 60 seconds unless set), counted with password-reset and verification mails. The next request answers `429` and sends nothing.
- A code allows three wrong attempts. An address allows ten failed attempts across all its codes in fifteen minutes, then every code check answers `429` with `code: "TOO_MANY_CODE_ATTEMPTS"`, even with the right code, until the oldest attempt is fifteen minutes old. A right code clears the count.
- Anyone who knows an address can trigger that lock. Keep a password or a passkey for accounts that cannot wait.
- A link opened after 15 minutes is refused. The user asks for a new one.

:::

## Configuration

<!-- sovrium:options MagicLinkStrategySchema -->

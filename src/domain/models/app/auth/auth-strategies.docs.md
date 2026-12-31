# Strategies Overview

> The auth.strategies array: the sign-in types, how to pick between them, and the rules validation enforces.

Use when the person asks: "let people log in with Google", "no passwords, just an email link", "which login should I use?", "add another way to sign in".

## Operation

No operation ships for this yet: edit the config below. (`set_access` and `add_page` with `signed-in` write `emailAndPassword` alone when the app has no `auth`.)

## Config

```yaml
auth:
  strategies:
    - { type: emailAndPassword } # a password form
    - { type: oauth, providers: [google, github] } # a "continue with…" button
```

Every declared strategy is offered, and one user may hold several. All of them land in the same accounts, roles and sessions.

## Choosing

- `emailAndPassword`: a password form. The only one two-factor authentication sits on (**Email & Password**).
- `magicLink`: a one-time link in the inbox, for a customer portal with occasional logins (**Magic Link & Email OTP**).
- `oauth`: a "continue with…" button, for staff who already have work accounts: no password to leak or reset (**Social & OAuth Providers**).
- `anonymous`: start at once as a guest (**Guest Sign-in**).
- `phone`: a code texted to a phone number; `wallet`: signing a message with an Ethereum or Solana wallet (**Phone & Wallet Sign-in**).
- A mixed audience, some federated and some not: `emailAndPassword` and `oauth`.

## Constraints

- An empty array is refused. Omit `auth` entirely for an app with no sign-in.
- Two entries with the same `type` are refused. Declare each strategy once.
- `twoFactor` without an `emailAndPassword` strategy is refused.
- `type: emailOtp` is refused: email codes turn on with the `emailOtp` email template.
- Magic links and codes need SMTP. Without it the app boots, logs a warning, sends no mail, and a sign-in link form tells the reader no link was sent.

## Prove it live

`sovrium validate app.yaml` accepts the config; writing the same `type` twice makes it fail.

## Configuration

<!-- sovrium:options AuthStrategySchema -->

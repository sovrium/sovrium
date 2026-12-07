# Registration Control

> Whether a stranger may create an account at all: a decision independent of which strategies are enabled.

Strategies say how people sign in. `allowSignUp` says whether a stranger may create an account. Sign-up is closed unless you open it.

```yaml
auth:
  allowSignUp: true # a public product anyone can join
  strategies:
    - type: emailAndPassword
```

With sign-up closed, accounts come from an admin, an invitation or the first-admin environment variables. Closed sign-up covers every way in: passwords, magic links, email codes, social providers, and single sign-on providers that do not set their own `allowSignUp`. A `magicLink` strategy's own `allowSignUp` wins for links.

## Which path

| You want                                         | Set                                                                 |
| ------------------------------------------------ | ------------------------------------------------------------------- |
| A public product anyone can join                 | `allowSignUp: true`                                                 |
| A closed app, users onboarded by email           | Omit `allowSignUp`, and send invitations                            |
| A closed app, accounts made by a script          | Omit `allowSignUp`, and use the admin create-user API               |
| Federated-only access, no local accounts         | Omit `allowSignUp`, and add an `oauth` strategy                     |
| Accounts by email link only, no password sign-up | `{ type: magicLink, allowSignUp: true }` with `allowSignUp` omitted |
| A closed app your colleagues join on their own   | Omit `allowSignUp`, and claim `domains` (**Email Domains**)         |
| Only addresses of your company's domains         | `allowedEmailDomains` (**Email Domains**)                           |

## Open sign-up reaches your tables

Every new account gets `defaultRole` (`member` unless you set it). A table open to `authenticated`, or to that role, is open to anyone who signs up. At each boot with `allowSignUp: true`, a `⚠ Open sign-up` line names the role, each reachable table and its operations.

Close it with `allowSignUp: false`, or grant those permissions only to roles a new account does not get.

:::details Which buckets the open sign-up warning lists

- A bucket with no `upload`, or with no `download` and not `public`, is listed with the operations a new account reaches, for example `contracts (upload, download)`.
- A bucket granting only roles a new account does not get is left out, as are a public bucket's reads.
- Delete is not listed: without a `delete` rule, a caller removes only her own files.

:::

## Asking for the person's name

A sign-up form asks for an email and a password. Add `name` to its `fields` to ask for a name too. Without it, the account is named after the part of the address before the `@`.

```yaml
- type: form
  action:
    type: auth
    method: signup
    strategy: email
    fields:
      - { name: name, label: Full name }
      - { name: email, label: Email }
      - { name: password, label: Password }
```

A sign-up form on a sign-in page an application's sign-in request opened continues that request: at once when the new account is signed in, or once the address is confirmed from its mailed link, which checks the request again (see **OAuth Server**).

To show a "Create an account" link only while sign-up is open, gate it with `visibility: { declares: auth.signUp }`. `unlessDeclares: auth.signUp` shows a component only while it is closed.

:::details What a sign-up page says when it refuses

- An address it will not take: "We could not create an account with this address. If it already has one, sign in or reset your password."
- Sign-up closed: "This app is not open to new accounts. If you already have one, sign in."
- Any other refusal: "We could not create your account. Try again in a moment."
- Each is in the page language and never says the address has an account. Where addresses must be confirmed, a taken address gets the same "Check your email" as a free one.
- An app that signs people in at sign-up reveals that an address is taken. Require email verification to hide it.
- A name is stored as plain text. A picture cannot be set at sign-up (social and SSO sign-ins keep the provider's). A language must be one the app declares. A sign-up breaking one of these answers `400` and makes no account.

:::

## Invitations

With sign-up closed, an invitation lets a person set their own password: an admin issues a single-use token and Sovrium emails the link.

```yaml
auth:
  strategies:
    - type: emailAndPassword
  invitationTokenExpiry: 7d # default 72h
```

`invitationTokenExpiry` is a number followed by `s`, `m`, `h` or `d`, or a bare number of milliseconds. Anything else fails validation. A token works once.

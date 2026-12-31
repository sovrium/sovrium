# Registration Control

> Whether a stranger may create an account at all: a decision independent of which strategies are enabled.

Use when the person asks: "let anyone sign up", "only people I invite", "close registrations", "what role does a new user get?".

## Operation

No operation ships for this yet: edit the config below. (Sign-in turned on by `set_access` or `add_page` leaves sign-up closed.)

## Config

```yaml
auth:
  allowSignUp: true # a public product anyone can join; closed when omitted
  defaultRole: member # what every new account gets
  invitationTokenExpiry: 7d # default 72h
  strategies: [{ type: emailAndPassword }]
```

Strategies say how people sign in; `allowSignUp` says whether a stranger may create an account. Which path:

- A closed app, users onboarded by email: omit `allowSignUp` and send invitations; an invitation lets the person set her own password from a single-use emailed link.
- A closed app, accounts made by a script: omit it and use the admin create-user API.
- Federated-only access: omit it and add an `oauth` strategy.
- Accounts by email link only: `{ type: magicLink, allowSignUp: true }` with `auth.allowSignUp` omitted.
- Colleagues join on their own: claim `domains`; only your company's addresses: `allowedEmailDomains` (**Email Domains**).

The sign-up form itself is on **Sign-up Form**.

## Constraints

- With sign-up closed, accounts come from an admin, an invitation or the first-admin environment variables. Closed sign-up covers passwords, magic links, email codes, social providers, and single sign-on providers that do not set their own `allowSignUp`. A `magicLink` strategy's own `allowSignUp` wins for links.
- Every new account gets `defaultRole` (`member` unless set). A table open to `authenticated`, or to that role, is open to anyone who signs up. At each boot with `allowSignUp: true`, a `⚠ Open sign-up` line names the role, each reachable table and its operations. Close it with `allowSignUp: false`, or grant those permissions only to roles a new account does not get.
- Refused at start: a `defaultRole` that administers the app (`admin`, or a role as high), since every new account would administer it. Write `member`, or a role below `admin`.
- `invitationTokenExpiry` sets how long an invitation link works, to the app or to an organisation: a number followed by `s`, `m`, `h` or `d`, or a bare number of milliseconds. Anything else fails validation. A link works once.

## Constraints on buckets in the warning

- A bucket with no `upload`, or with no `download` and not `public`, is listed with the operations a new account reaches, for example `contracts (upload, download)`.
- A bucket granting only roles a new account does not get is left out, as are a public bucket's reads.
- Delete is not listed: without a `delete` rule, a caller removes only her own files.

## Prove it live

Start the app with `allowSignUp: true`: the boot log prints the `⚠ Open sign-up` line naming `member` and each table it reaches.

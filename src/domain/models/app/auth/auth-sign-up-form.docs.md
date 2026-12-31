# Sign-up Form

> The form that creates an account: asking for a name, showing a sign-up link only while sign-up is open, and what it says when it refuses.

Use when the person asks: "add a sign-up page", "ask for their full name when they register", "hide the create account link when registration is closed".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  allowSignUp: true
  strategies: [{ type: emailAndPassword }]
pages:
  - name: sign-up
    path: /sign-up
    components:
      - type: form
        action:
          type: auth
          method: signup
          strategy: email
          fields:
            - { name: name, label: Full name }
            - { name: email, label: Email }
            - { name: password, label: Password }
  - name: sign-in
    path: /sign-in
    components:
      - type: link # shown only while sign-up is open
        props: { href: /sign-up }
        content: Create an account
        visibility: { declares: auth.signUp }
```

A sign-up form asks for an email and a password; add `name` to its `fields` to ask for a name too. Without it, the account is named after the part of the address before the `@`. `visibility: { declares: auth.signUp }` shows a component only while sign-up is open; `unlessDeclares: auth.signUp` only while it is closed.

## Constraints

- A name is stored as plain text. A picture cannot be set at sign-up (social and SSO sign-ins keep the provider's). A language must be one the app declares. A sign-up breaking one of these answers `400` and makes no account.
- A sign-up form on a sign-in page an application's sign-in request opened continues that request: at once when the new account is signed in, or once the address is confirmed from its mailed link, which checks the request again (**OAuth Server**).

## Constraints on refusal messages

- An address it will not take: "We could not create an account with this address. If it already has one, sign in or reset your password."
- Sign-up closed: "This app is not open to new accounts. If you already have one, sign in."
- Any other refusal: "We could not create your account. Try again in a moment."
- Each is in the page language and never says the address has an account. Where addresses must be confirmed, a taken address gets the same "Check your email" as a free one. Without SMTP, both read that no confirmation link was sent.
- With `requireEmailVerification`, a sign-up with an address that already has an account is answered like any other, and the owner is mailed that someone tried. Without it the sign-up says the address is taken.
- An app that signs people in at sign-up reveals that an address is taken. Require email verification to hide it.

## Prove it live

With `allowSignUp` omitted, submitting the form shows "This app is not open to new accounts. If you already have one, sign in."

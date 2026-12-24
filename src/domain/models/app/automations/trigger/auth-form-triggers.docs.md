# Auth & Form Triggers

> Start an automation on a sign-up, a sign-in, a sign-out, a password reset, a verified address or an accepted invitation.

Use when the person asks: "send a welcome email when someone signs up", "tell me when a new member joins", "onboard invited colleagues", "log every sign-in".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
automations:
  - name: welcome-new-user
    trigger: { type: auth, events: [emailVerified] }
    actions:
      - name: welcome
        type: email
        operator: send
        props:
          to: '{{trigger.data.user.email}}'
          subject: Welcome aboard
          body: 'Thanks for joining, {{trigger.data.user.name}}.'
```

<!-- sovrium:options AuthTriggerSchema -->

## Constraints

- `signUp`: an account is created, by any enabled strategy.
- `signIn`: a password, a followed magic link, single sign-on, a passkey or a completed second factor opens a session. Not when the sign-up form opens its own session, a sign-in is refused, or a magic link is only requested.
- `signOut`: the person signs out. Not when a session is revoked or expires, or the account is banned.
- `passwordReset`: a reset is completed with a valid link. Not when only requested, or the link is invalid or expired.
- `emailVerified`: the address becomes verified. Not on a later account update.
- `invitationAccepted`: an invited person sets a password through the invitation link. Not when the link is invalid, expired, revoked or used, or the invitation is only sent.
- Every event hands `{{trigger.data.event}}` and `{{trigger.data.user.*}}` (`id`, `email`, `name`, `role`); never a session, a link token or a password.
- A first sign-in that creates the account (a first magic link or single sign-on) fires both `signUp` and `signIn`.
- `events` is the only narrowing property. To keep one role, domain or provider, start with a `filter` step.
- Under `requireEmailVerification: true`, `signUp` fires for an account that cannot sign in yet: send a welcome on `emailVerified` so a mistyped address does not bounce it.

## Constraints on invitations

- Sending an invitation creates the account and fires `signUp`. Accepting fires `emailVerified` (for an unverified address), then `invitationAccepted`, then `signIn`.
- Onboard on `invitationAccepted`: `signIn` fires again at every sign-in.
- It adds `{{trigger.data.role}}`, `{{trigger.data.invitedBy.*}}` (`id`, `email`, `name`, empty when unknown) and `{{trigger.data.invitationCreatedAt}}`.
- On a form being submitted: **Form Submission Trigger**.

## Prove it live

Sign up with a new address and follow the verification link: the run history shows one `welcome-new-user` run and the welcome email arrives.

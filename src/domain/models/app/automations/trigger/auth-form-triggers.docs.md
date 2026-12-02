# Auth & Form Triggers

> The two triggers a person starts by using your app: authenticating, or submitting a form.

## Auth trigger

An auth trigger fires on a sign-up, a sign-in, an invitation accepted and the other events below.

```yaml
automations:
  - name: welcome-new-user
    trigger:
      type: auth
      events: [signUp]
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

| Event                | Fires when                                                                                                             | Does not fire when                                                                             |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `signUp`             | An account is created, by any enabled strategy                                                                         | —                                                                                              |
| `signIn`             | A sign-in way opens a session: a password, a followed magic link, single sign-on, a passkey, a completed second factor | The sign-up form opens its own session; the sign-in is refused; a magic link is only requested |
| `signOut`            | The person signs out                                                                                                   | A session is revoked, the account is banned, or the session expires                            |
| `passwordReset`      | A password reset is completed with a valid link                                                                        | A reset is only requested; the link is invalid or expired                                      |
| `emailVerified`      | The address becomes verified                                                                                           | The account is updated later                                                                   |
| `invitationAccepted` | An invited person sets their password through their invitation link                                                    | The link is invalid, expired, revoked or already used; the invitation is only sent             |

Every event hands its actions `{{trigger.data.event}}` and `{{trigger.data.user.*}}` (`id`, `email`, `name`, `role`). It never hands a session, a link token or a password.

:::details When an auth trigger fires twice, or cannot be narrowed

- A first sign-in that creates the account (a first magic link or single sign-on) fires both `signUp` and `signIn`.
- `events` is the only narrowing property. To keep one role, domain or provider, start with a `filter` step.

:::

### Accepting an invitation

Sending an invitation creates the account and fires `signUp`. Accepting it fires `emailVerified` (for an unverified address), then `invitationAccepted`, then `signIn`. Onboard on `invitationAccepted`: `signIn` fires again at every sign-in.

It adds `{{trigger.data.role}}`, `{{trigger.data.invitedBy.*}}` (`id`, `email`, `name`, empty when unknown) and `{{trigger.data.invitationCreatedAt}}`.

### `signUp` and `emailVerified` are not interchangeable

Under `requireEmailVerification: true`, `signUp` fires for an account that cannot sign in yet. Send a welcome on `emailVerified` so a mistyped address does not bounce it.

## Form trigger

A form trigger fires when a top-level form is submitted. **Triggers Overview** covers `event: opened`.

```yaml
forms:
  - name: contact-request

automations:
  - name: route-contact-request
    trigger:
      type: form
      form: contact-request
    actions:
      - name: createLead
        type: record
        operator: create
        props:
          table: leads
          data: { email: '{{trigger.data.email}}' }
```

<!-- sovrium:options FormTriggerSchema -->

`form` names a declared form, not a page path, so a form on several pages has one trigger. Values arrive at `{{trigger.data.<field>}}`. A signed-in submitter is at `{{trigger.user.*}}`, and the submission's language at `{{trigger.data.meta.language}}`.

:::details When a form trigger is refused or empty

- A `form` naming no declared form fails `sovrium validate`, so a rename cannot silently stop it.
- An anonymous submitter has no `trigger.user`. A field named `user` lands under `{{trigger.data.*}}`.
- `meta.language` is empty in an app that declares no languages.

:::

```yaml
automations:
  - name: route-access-request
    trigger: { type: form, form: request-access }
    actions:
      - name: tellTheTeam
        type: email
        operator: send
        props:
          to: ops@example.com
          subject: 'Access request from {{trigger.user.name}}'
          body: '{{trigger.user.name}} ({{trigger.user.email}}) asks for access: {{trigger.data.reason}}'
```

### Which half of the submission to use

The submitter does not wait for the automation. Work that must finish before they see the reply belongs in the form's own `onSuccess`.

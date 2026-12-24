# Email Bounces & Suppression

> Record a provider's bounces and complaints on the suppression list, so no list email goes to that address again, and put someone back on a list.

Use when the person asks: "stop sending to addresses that bounce", "handle the mail provider's bounce webhook", "she wants the digest again", "put this address back on the newsletter".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: MAIL_WEBHOOK_SECRET }]
automations:
  - name: provider-bounces
    trigger:
      type: webhook
      method: POST
      auth: { type: hmac, scheme: svix, secret: $env.MAIL_WEBHOOK_SECRET } # required
    actions:
      - name: recordBounce
        type: email
        operator: suppress
        props:
          address: '{{trigger.data.body.data.to}}'
          reason: bounce
          messageId: '{{trigger.data.body.data.message_id}}'
  - name: put-back-on-digest
    trigger: { type: manual, requiredRole: admin }
    actions:
      - name: putBack
        type: email
        operator: unsuppress # without category: every category
        props: { address: '{{trigger.data.email}}', category: digest }
```

<!-- sovrium:options EmailSuppressActionSchema -->

<!-- sovrium:options EmailUnsuppressActionSchema -->

## Constraints on who may suppress

- Refused at validation, for `email/suppress` and `email/unsuppress`: a webhook without `auth`, a form submission, a `session` webhook or a `manual` trigger whose `requiredRole` is not an admin role, a `record` trigger on new rows of a table anyone can add rows to without signing in (its `create` permission is `all`, or a form open to everyone files into it), an `auth` trigger on `signUp`, `signIn` or `signOut` while `auth.allowSignUp` is `true`, and an inbound `email` trigger.
- Accepted: a record trigger on updates alone, and an `auth` trigger on `emailVerified`, `invitationAccepted` or `passwordReset`.
- The check follows `automation/call`: an automation one of these starts may not reach the step through a call, directly or through further calls. Validation refuses the path, and the step refuses itself when it runs, judged on the automation that started the chain.
- A signed webhook, a schedule or an admin's manual automation can still call a helper that suppresses or lifts an address; otherwise let the recipient leave through the unsubscribe link.

## Constraints on lifting

- An admin does the same with `DELETE /api/admin/email/suppressions`, the address in a JSON body.
- An entry recorded for a `bounce` or a `complaint` stays unless you set `force: true`. The step fails, or the route answers `409`, naming the reason.
- Each lift is written to the audit log with the category, never the address.
- The suppression list is personal data: the account export lists it, and erasure deletes it.

## Prove it live

Send a signed test bounce from the provider: the address appears in the suppression list, and the next list email to it reads `skipped`.

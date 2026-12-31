# Action Types: Notification Action

> **Feature Area**: Automations - In-app notifications, per-user preferences, the notifications API, and text messages through the operator's SMS gateway
> **Schema**: `src/domain/models/app/automations/actions/notification/index.ts`, `src/domain/models/app/notifications/index.ts`
> **API Routes**: `GET /api/notifications`, `POST /api/notifications/:id/read`, `POST /api/notifications/read-all`, `GET /api/notifications/preferences`, `PUT /api/notifications/preferences`

---

## US-AUTOMATIONS-ACTIONS-NOTIFICATION: Notification Action

**As a** developer,
**I want to** declare the kinds of notification my app sends and notify people of a mention, a reply or an invitation from a workflow,
**so that** each person finds her notifications in the app, receives them by email or in a digest as she chose for each kind, and marks them read — without my app building a notifications table and a row rule of its own — and so that a workflow can text a customer through the SMS gateway the host runs, without my app carrying a vendor's API.

### Overview

An app declares its kinds under the top-level `notifications` key, each with the channels it reaches by default. A `{ type: notification, operator: create }` step writes one notification per recipient. Each recipient's preference for the kind decides where it goes:

- **in the app** — a row she lists through `GET /api/notifications`;
- **by email** — sent to her account address through the app's email transport;
- **in a digest** — kept for a periodic summary, which the engine does not send: a notification kept only for the digest is neither listed nor emailed, and is removed `retention.days` after it was created.

A notification never copies a field of the record it is about: it stores the record's table and id, and its title and text are the step's own templates. Opening it reads the record under the reader's permissions at that moment, so a record she may no longer read answers `404`.

### Configuration

```yaml
notifications:
  kinds:
    - name: mention
      label: Mentions
      channels: { inApp: true, email: true }
    - name: reply
      label: Replies
      channels: { inApp: true, digest: true }
  retention:
    days: 90 # read notifications older than this are deleted; unread ones stay

automations:
  - name: notify-mentions
    trigger:
      type: comment
      table: tickets
      filter: { mentionsOnly: true }
    actions:
      - name: notify
        type: notification
        operator: create
        props:
          kind: mention
          recipients: '{{trigger.mentions}}'
          source: { table: tickets, recordId: '{{trigger.record.id}}' }
          title: '{{trigger.comment.author.name}} mentioned you on {{trigger.record.title}}'
```

`recipients` is one template that renders a list of user ids (as above), or a list of templates. An id that names no person is skipped. A kind the configuration does not declare is refused when it is loaded. A channel left out of a kind takes its default: in the app on, email and digest off.

### The notifications API

Every route requires a session and reads the caller's own rows only; another person's notification answers `404`, exactly as an unknown id.

| Route                                | Answers                                                                           |
| ------------------------------------ | --------------------------------------------------------------------------------- |
| `GET /api/notifications`             | `{ notifications, unreadCount }` — hers, newest first                             |
| `POST /api/notifications/:id/read`   | `{ notification, unreadCount }` — marks the one she opened                        |
| `POST /api/notifications/read-all`   | `{ marked, unreadCount }` — the explicit "Mark all read"                          |
| `GET /api/notifications/preferences` | `{ preferences }` — one entry per declared kind, her channels or the defaults     |
| `PUT /api/notifications/preferences` | the same — changes the channels it names, per kind; an undeclared kind is refused |

Opening the notification list marks nothing read: only the item she opens is marked, and "Mark all read" is an explicit action.

### Text messages (`sms`)

A `{ type: notification, operator: sms }` step sends one text message to each number of `to` through the SMS gateway the operator configures in the environment, as SMTP is configured for mail (DEC-1398). It is not tied to a kind or to preferences: it texts the numbers the workflow names, typically a customer's from the record or the form.

```yaml
automations:
  - name: text-shipping-notice
    trigger: { type: record, table: orders, event: update }
    actions:
      - name: textCustomer
        type: notification
        operator: sms
        props:
          to: '{{trigger.record.phone}}'
          body: 'Your order {{trigger.record.reference}} has shipped.'
```

| Prop   | Rule                                                                                                          |
| ------ | ------------------------------------------------------------------------------------------------------------- |
| `to`   | One phone number, or a list (or a template rendering to one) of at most 10, each `+` and 8 to 15 digits       |
| `body` | A template rendering to 1 to 1600 characters; line feeds are kept, any other control character fails the step |

| Variable                          | Default | Meaning                                                                                                                                                                           |
| --------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SMS_GATEWAY_URL`                 | unset   | The gateway's endpoint, `https://` (or `http://` to a host the outbound guard allows). Unset, an `sms` step fails naming this variable                                            |
| `SMS_GATEWAY_FORMAT`              | `json`  | `json`: a POST of `{ to, from, body }`, with `Authorization: Bearer <token>` when a token is set. `twilio`: a form POST of `To`, `From`, `Body`, with HTTP Basic `<user>:<token>` |
| `SMS_GATEWAY_TOKEN`               | unset   | The gateway's token; with `twilio`, the password half of Basic                                                                                                                    |
| `SMS_GATEWAY_USER`                | unset   | With `twilio`, the account (the user half of Basic); required there                                                                                                               |
| `SMS_FROM`                        | unset   | The sender number or name sent as `from`; required with `twilio`                                                                                                                  |
| `SOVRIUM_AUTOMATION_SMS_PER_HOUR` | `50`    | The most messages one automation sends over any 60 minutes, one per recipient, 0 to 100000                                                                                        |

- **Ceiling**: a step whose recipients would take its automation past `SOVRIUM_AUTOMATION_SMS_PER_HOUR` sends **none** and fails, naming the step, the ceiling and the variable. Each message counts, in a loop, after a pause, under `flow/goto`, through `automation/call` or a script's `context.actions`, against the automation whose step sends it; each step execution counts against the run's `SOVRIUM_AUTOMATION_MAX_RUN_STEPS`.
- **Outbound**: the gateway is called through the outbound guard as an `http` step is (`SOVRIUM_EGRESS_ALLOW_HOSTS`, `SOVRIUM_EGRESS_PROXY`, the private-address rule, which `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` lifts for a gateway on the same network), with a 10-second abort timeout. A redirect is not followed; a status outside 2xx fails the step naming it.
- **Refusals** name the step and the position or the bound (`recipient 2 is not a phone number in international form`), never a number or the text.
- **Boot**: a malformed `SMS_GATEWAY_URL`, an unknown `SMS_GATEWAY_FORMAT`, `twilio` without `SMS_GATEWAY_USER`, `SMS_GATEWAY_TOKEN` or `SMS_FROM`, and a `SOVRIUM_AUTOMATION_SMS_PER_HOUR` that is not a whole number from 0 to 100000 each refuse to start, naming the variable. `SOVRIUM_AUTOMATION_DISABLED_ACTIONS=notification.sms` (DEC-1395) refuses an app that declares the step.
- **Never sent twice** (DEC-1421 points 2 and 4): `retry` re-runs an sms step only when the gateway took nothing and the failure was not a timeout; once a message was accepted, or on a timeout, the step fails saying how many of how many were sent and that it was not retried. A number written twice in `to` is texted once and counted once. **Unit contract**: a timeout is never retried (`notification-sms.ts`), which an E2E would need a ten-second hang per attempt to show.
- **Where the instance may text** (DEC-1421 point 3): `SMS_ALLOWED_COUNTRY_CODES` lists the calling codes (`33,32,41`, or `*`). Unset, the step sends nothing and fails naming it; a recipient whose number begins with no listed code fails the step by position before anything is sent; a malformed value refuses the boot.
- **Credentials over the network** (DEC-1421 point 5): an `http://` gateway with `SMS_GATEWAY_TOKEN` or `SMS_GATEWAY_USER` set refuses the boot naming `SMS_GATEWAY_URL`, unless its host is loopback.
- **The ceiling counts per server process**, from its start (DEC-1421 point 6): a restart counts afresh, and each instance counts its own.

### Recipe: a reminder a person sets for herself

A reminder is not an object of its own: it is a row of a table the app declares, and one `cron` automation delivers it (DEC-1568). The table's person is its `created-by` field, which the engine stamps and the client cannot choose, and a row rule on that field keeps each person to her own reminders. A declared form placed on a record's page sets one on that record. The automation runs every five minutes as the app, lists the reminders due and not yet sent, notifies each one's person with a `reminder` kind (in the app, and by email when the kind and her preference say so) and stamps `sent_at`, so each is delivered once; a date moved later is simply not due yet, and a deleted reminder is not listed. Erasing an account deletes the reminders she set. The full configuration is in the notifications manual.

### Step Output

| Operator | Output                                                                                            |
| -------- | ------------------------------------------------------------------------------------------------- |
| `create` | `{ notified }` — how many recipients the step wrote a notification for                            |
| `sms`    | `{ sent, ids }` — how many messages the gateway accepted, and its message ids (never the numbers) |

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                                                               | Status |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-NOTIFICATION-001 | A comment mentioning one member notifies that member only, naming its ticket by table and id and copying none of its fields                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-NOTIFICATION-002 | A member who turned email off for mentions receives the mention in the app and no email, while a colleague left on the default receives both                                                                            | ✅     |
| APP-AUTOMATION-ACTION-NOTIFICATION-003 | Mark all read brings the caller's unread count to zero and leaves a colleague's count unchanged                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-NOTIFICATION-004 | Each member lists only her own notifications, newest first, and a signed-out caller lists none                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-NOTIFICATION-005 | Marking another person's notification read answers 404 exactly as an unknown id does, and leaves hers unread                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-NOTIFICATION-006 | Marking one notification read marks that one only and lowers the unread count by one                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-NOTIFICATION-007 | A notification step naming a kind the app does not declare is refused when the configuration is loaded, naming the kind                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-NOTIFICATION-008 | The retention sweep deletes notifications read more than 90 days ago by default, and keeps unread ones and recently read ones                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-NOTIFICATION-009 | The retention sweep deletes a digest-only notification created more than 90 days ago although it was never read, and keeps one created inside the window                                                                | ✅     |
| APP-AUTOMATION-ACTION-NOTIFICATION-010 | An `sms` step texts a customer through a `json` gateway: one POST of to, from and body with the bearer token, the step answering sent 1 and the gateway's id, and no run row holding the token                          | ✅     |
| APP-AUTOMATION-ACTION-NOTIFICATION-011 | Under `SMS_GATEWAY_FORMAT=twilio` the step sends a form POST of To, From and Body with HTTP Basic built from the gateway user and token                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-NOTIFICATION-012 | With no gateway configured the step fails naming SMS_GATEWAY_URL, and a malformed gateway URL, an unknown format or twilio without its user refuses to start naming the variable                                        | ✅     |
| APP-AUTOMATION-ACTION-NOTIFICATION-013 | A recipient not in international form, more than 10 recipients, an empty or over-long body and a control character each fail the step by position or bound, send nothing and never quote the number                     | ✅     |
| APP-AUTOMATION-ACTION-NOTIFICATION-014 | Under an hourly ceiling of 2, a step for 3 recipients sends none and fails naming SOVRIUM_AUTOMATION_SMS_PER_HOUR, a step for 2 is sent, and a repeat texting once per pass stops sending at the ceiling                | ✅     |
| APP-AUTOMATION-ACTION-NOTIFICATION-015 | A gateway host outside SOVRIUM_EGRESS_ALLOW_HOSTS is refused naming the host before anything is sent, and a gateway answering a redirect fails the step naming the status without following it                          | ✅     |
| APP-AUTOMATION-ACTION-NOTIFICATION-016 | In a confidential automation the message is sent, and neither the number nor the text reaches the run's rows, its steps or its error                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-NOTIFICATION-017 | With SOVRIUM_AUTOMATION_DISABLED_ACTIONS listing notification.sms, an app declaring an sms step inside a loop refuses to start, naming the automation, the step and the variable                                        | ⏳     |
| APP-AUTOMATION-ACTION-NOTIFICATION-018 | An sms step with `retry` whose gateway took the first message and refused the second fails without a further attempt, saying 1 of 2 were sent and that it was not retried, and no number is texted twice                | ✅     |
| APP-AUTOMATION-ACTION-NOTIFICATION-019 | Without SMS_ALLOWED_COUNTRY_CODES an sms step sends nothing and fails naming it, a recipient outside the listed calling codes fails the step by position before anything is sent, and a malformed list refuses to start | ✅     |
| APP-AUTOMATION-ACTION-NOTIFICATION-020 | A number written twice in `to` is texted once and counted once, and an `http://` gateway carrying a token refuses to start naming SMS_GATEWAY_URL while a loopback one starts                                           | ✅     |
| APP-AUTOMATION-ACTION-NOTIFICATION-021 | A person sets a reminder on a task from the task’s page, the task already chosen, and finds it in her own list, while another person’s list shows only hers                                                             | ✅     |
| APP-AUTOMATION-ACTION-NOTIFICATION-022 | A person changes her reminder’s date and deletes it, and another person reading, changing or deleting it is answered 404 exactly as a reminder that does not exist, and cannot set one in her name                      | ✅     |
| APP-AUTOMATION-ACTION-NOTIFICATION-023 | The scheduled delivery notifies each due, unsent reminder’s person alone, in the app and by email, about its task, stamps it sent, and delivers it no second time on the next fire                                      | ✅     |
| APP-AUTOMATION-ACTION-NOTIFICATION-024 | A reminder moved to a later date is not delivered once its old date has passed and waits unsent for its new one, and a deleted reminder is never delivered, while a due reminder beside them is                         | ✅     |
| APP-AUTOMATION-ACTION-NOTIFICATION-025 | Once a person’s account is erased, every reminder she set is deleted from the table rather than left without a person, and another person’s reminders stay                                                              | ✅     |

### Regression Tests

| Spec ID                                       | Workflow                                                                                     | Status |
| --------------------------------------------- | -------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-NOTIFICATION-REGRESSION | Members are notified of their mentions as each chose, list only their own and mark them read | ✅     |

### Security and privacy

- Every notifications route requires a session and answers `404` for anything that is not the caller's; responses are shaped by the notifications wire schemas, never raw rows.
- A broadcast is written in batches, so a long recipient list never holds one transaction open.
- Notifications and notification preferences are personal data: both are listed in the account export (`notifications`, `notificationPreferences`) and hard-deleted when the account is erased. A notification whose source record is erased stays, and opening it answers `404`.

### Out of Scope

- The bell and the notifications page in the interface: a component that reads this API is its own story.
- Push notifications to a phone.
- A vendor's SMS API beyond the two gateway formats (DEC-1324: a connector catalogue item).
- Inbound text messages and delivery receipts: a gateway's webhook reaches a `webhook` trigger.

### Implementation References

- **Schema**: `src/domain/models/app/notifications/notifications.ts`
- **Schema**: `src/domain/models/app/automations/actions/notification/create.ts`
- **Schema**: `src/domain/models/app/automations/actions/notification/sms.ts`
- **Environment**: `src/domain/models/process-env/sms-gateway.ts` (the gateway variables and the hourly ceiling, read at boot)
- **Decision**: DEC-1398 (the gateway, the all-or-nothing ceiling, the guard); DEC-1421 (no second send, the country codes, clear-text credentials, the ceiling per process); DEC-1568 (the reminders recipe)
- **Wire contract**: `src/domain/models/api/automations/notifications.ts`
- **E2E Spec**: `specs/automations/actions/notification.spec.ts`

### Inspiration Sources

- GitHub and Linear notification inboxes (per-kind, per-channel preferences; "Mark all as read")
- Slack's per-channel notification preferences
- Typeform's follow-up text messages and SMS by Zapier
- Notion's reminders on a date or on a database item's date, in the app and by email

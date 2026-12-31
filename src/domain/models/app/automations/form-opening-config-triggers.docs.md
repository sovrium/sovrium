# Form Opening and Config Triggers

> Start an automation when a form opens (to send invitations), or when a new configuration of the app is applied (to announce a publication).

Use when the person asks: "when the survey opens, email the invitees", "send the link to everyone when registrations open", "tell the team when a new version goes live", "post in our channel after each deploy".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: TEAM_WEBHOOK_URL }]
tables:
  - name: invitees
    fields: [{ id: 1, name: email, type: email }]
forms:
  - id: 1
    name: workshop-feedback
    title: Workshop feedback
    submitTo: { table: invitees }
    availability: { opensAt: '2026-03-01T09:00:00Z' }
    fields: [{ kind: table-field, column: email, required: true }]
automations:
  - name: invite-to-survey
    trigger: { type: form, form: workshop-feedback, event: opened }
    actions:
      - { name: people, type: record, operator: list, props: { table: invitees } }
      - name: invite
        type: loop
        operator: each
        props:
          items: '{{people.records}}'
          actions:
            - name: send
              type: email
              operator: send
              props:
                {
                  to: '{{loop.item.email}}',
                  subject: Tell us how it went,
                  body: 'The survey is open: {{trigger.data.shortUrls.[0]}}',
                }
  - name: announce-publication
    trigger: { type: config-applied }
    actions:
      - name: tellTheTeam
        type: http
        operator: post
        props:
          { url: $env.TEAM_WEBHOOK_URL, body: { text: 'Version {{trigger.data.version}} is live' } }
```

## Constraints on a form opening

- One run per opening: the form's `opensAt` passing, or a `draft` form being published. The run reads `{{trigger.data.form}}`, `url`, `shortUrls`, `opensAt` and `closesAt`; no person is in it.
- Sends nothing: a form first seen already open (ship it as a draft, or with an `opensAt`); an `opensAt` that passed while the server was stopped once `closesAt` has passed too (before that, it runs at the next start); a form already holding its `maxSubmissions` answers.
- An `email/suppress` step behind a submission is refused; behind an opening it is allowed.

## Constraints on `config-applied`

- It starts the first time the database records a configuration: at a start after a deploy, or on a reload of an edited file. A restart on the same configuration starts nothing.
- The run reads `{{trigger.data.version}}` (a sha256 of the configuration as written), `previousVersion`, `source` (`start` or `reload`), `files`, `pages` (paths added, removed or changed) and `appliedAt`; never the configuration's content or a variable's value.
- Not announced: a change of an environment variable's value only, or a reformatted file (same version); going back to an earlier configuration (each version is announced once per database, across servers).
- A run a stop cuts in the middle is closed as interrupted and not started again.

## Prove it live

Edit a page title under `sovrium start --watch`: the run history shows one `announce-publication` run whose `source` is `reload`.

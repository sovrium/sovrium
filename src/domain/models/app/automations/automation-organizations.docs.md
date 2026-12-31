# Automations and Organizations

> In an app serving several customer companies, an automation works in the company of whoever started it, or in every one of them.

Use when the person asks: "remind every customer each morning", "which customer started this run?", "only the company's owner may start this", "where do the files of a run go?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  organizations: {}
tables:
  - name: invoices
    fields: [{ id: 1, name: reminded, type: checkbox }]
automations:
  - name: chase
    trigger: { type: manual, requiredRole: 'organization:owner' } # started by an owner, for her company
    actions:
      - { name: open, type: record, operator: list, props: { table: invoices } }
  - name: reminders
    organizations: all
    trigger: { type: cron, expression: '0 8 * * *' }
    actions:
      - { name: open, type: record, operator: list, props: { table: invoices } }
      - name: each
        type: loop
        operator: each
        props:
          items: '{{steps.open.records}}'
          actions:
            - name: mark
              type: record
              operator: update
              props:
                table: invoices
                id: '{{loop.item.id}}'
                organization: '{{loop.item.organization}}' # on every write
                data: { reminded: true }
```

## Constraints on where a run works

- A run started by a person's act stays in her organisation, and so do the values and digests it keeps: a scheduled run reads none of them. Its record steps need no `organization`.
- A run resumed after a wait, an approval or a restart, or replayed, goes on in the organisation it began in. It writes nothing there once the person it runs as left.
- Who reads its runs and answers its approvals: **Runs and Approvals per Organization**.
- No run starts or goes on in a closed organisation: it ends `cancelled`. Only an automation with `organizations: all` still works there, until its erasure begins.
- A run staff started from no organisation read them all and wrote in none. Started again from the console it does the same, whoever retries it and however many times, while the person who first started it is still staff; after that it reads nothing. Erasing her account also removes her from the run as who started it.
- A failed run with `onFailure: rollback` puts back what it wrote, in each organisation it wrote in.
- A file a run writes is its organisation's: a step of another one's run cannot open it. One of a run staff started from no organisation is read by staff alone.
- `{{trigger.organization}}` is the id of the organisation whose record, request or person started the run, empty for a schedule. An automation with `organizations: all` passes it to `organization` to answer where the question came from.

## Constraints on `organizations: all`

- A read covers every organisation unless the step names one, and each write names its own. A write whose `organization` is empty, unknown, being erased or erased fails the step and writes nothing.
- A file such a run makes belongs to no organisation, and only staff read it, until a step attaches it to a customer's record: it is then that organisation's, and no other's record may take it.
- Comment steps name no organisation: a comment belongs to the organisation of its record, and the automations it starts run there.
- A repeating record template on a customer table creates one record in each.

## Prove it live

Start `chase` as an owner of one organisation: its run lists that organisation's invoices. As someone of another, `GET /api/automations/runs/{runId}` answers `404`.

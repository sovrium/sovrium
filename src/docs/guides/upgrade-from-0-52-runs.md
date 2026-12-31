# Upgrade from 0.52: what a run answers and calls

> What the press of a button receives from its run in Sovrium 0.53, what code may call in a run started by an email, which runs are deleted with a received email, and which settings a run reads.

Use when the person asks: "my program no longer gets the result of the automation", "my code step says message-derived-destination", "validate warns about a variable from the secret store", "the runs of an old email are gone".

## Operation

No operation ships for this yet: name in the control each value the page needs from the run.

```yaml
automations:
  - name: prepare-estimate
    trigger: { type: manual }
    actions:
      - {
          name: price,
          type: code,
          operator: runTypescript,
          props: { code: "async function execute() { return { reference: 'E-2041' } }" },
        }
pages:
  - name: home
    path: /
    components:
      - type: button
        content: Get an estimate
        action:
          type: automation
          name: prepare-estimate
          await: true
          onSuccess: { navigate: '/estimate?reference=$response.output.reference' } # sent to the page
```

## Upgrading from 0.52: what a press answers

- **The answer to a press carries the run's `id`, `status` and `error`, and only the output values a control on the reader's page names**, such as `$response.output.url`. It holds for a button, a menu item, a row action and a form that start an automation. The control names them in its `onSuccess` or `onError`, one text, number, yes or no at a time.
- An administrator receives every step's output.
- **A program that needs the output starts the automation with `POST /api/automations/{name}/trigger`**, on an account the automation lets start it.

## Upgrading from 0.52: code in a run started by an email

In a run started by a received email, these calls of a `code` step reject with `message-derived-destination`, as `email.*` and `http.*` do:

- `ssh.command`, `transfer.*`, `browser.run`, `browser.agent`, `calendar.importIcs` and `computer.open`;
- a `file` call whose `source` is a web address;
- a `document` or `pdf` call given `{ url }`, and a `document` call with `allowRemoteAssets: true`.

Declare the call as a step of the automation, after the code. A file the app holds reads as usual.

## Upgrading from 0.52: the runs a received email led to

- **Deleting a received email deletes every run it led to**: the run it started, that run started again, and the runs these started, in other automations too. This holds when an administrator erases an address, when the sender's account (its address verified) is erased and after `retentionDays`. Runs kept from an earlier version are covered.
- **A run started by one of these is deleted `retentionDays` after the email (30 by default)**, even when `SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS` (90 unless set) keeps other runs longer. To keep a trace longer, write it to a table.
- The first start indexes the history of runs. It takes longer when that history is large: let it finish.

## Upgrading from 0.52: the server's settings

- **During a run, the server's settings come from the server's own environment.** A variable declared under `env` with `fromStore` and the name of a server setting (`SOVRIUM_*`, `BASE_URL`, `SMS_FROM`) sets nothing for the server; `$env.NAME` still gives its value to the steps.
- `sovrium validate` and the start name each one. Give it another name: it is refused from 0.54.0. To change the setting, set the variable where the server runs.

## Prove it live

Press the button as someone who is not an administrator: the page shows the values it names, and the answer in the browser's network panel holds no other output.

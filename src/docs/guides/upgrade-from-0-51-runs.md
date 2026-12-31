# Upgrade from 0.51: what a run shows

> What run history, emails and replays show in Sovrium 0.52.0: `***` for account passwords and credentials, and what to do instead.

Use when the person asks: "why does my run show ***?", "the new client no longer gets the password from our automation", "a replay says a value is not kept", "I can't find a run by its error".

## Operation

No operation ships for this yet: name the password only in the step that hands it over.

```yaml
- name: welcome
  type: email
  operator: send
  props:
    to: '{{trigger.data.email}}'
    subject: Your account
    body: 'Your first password: {{trigger.data.password}}'
```

## Upgrading from 0.51: runs that open an account

- The password an account is opened with reads `***` in the run history, failure emails, approval requests, what a failure automation receives, and the answer to whoever starts the run. Hand it over in an email or `webhook/response` step.
- Runs already recorded read the same way. Where a script, an agent or a called automation could open the account, every text and number that started such a run reads `***` until the run leaves the history. An email address stays readable under a name ending in `email` or `mail`.
- A run whose starting data is not kept (a body over 64 KiB, `history: minimal` or `none`, some older runs) shows `***` for every text. Send large files apart.
- **Passwords of runs recorded before the upgrade stay in the database and its backups until those runs leave the history**: 90 days, or `SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS`. Ask people who never changed a first password to change it.
- A new run that fails, is cancelled or times out keeps its starting data the same way, to be replayed. Readers see `***` for the password. Change it if it opened an account.

## Upgrading from 0.51: passwords a run does not hide

These can show, for example, on the run's page, in a failure email, in an approval request and its emails, or in what a failure automation receives. Their readers there are the people your app's configuration names: check who they are, and change a password found there.

- A second password sent and used by no step is shown once the run completes. Send only the account's.
- A password that is itself an email address, sent under a name that says email, is shown until the run that opens the account completes; in a run cut short or recorded before 0.52.0, until it leaves the history. Never use an address as a password.
- A password a step rewrote, or one under 8 characters inside a sentence, is not recognised. Use 8 characters or more and pass it on as it is.
- Older runs are judged by the configurations recorded at each start. If one never was, a run of that time can be shown whole. If the server log holds `[boot-ledger] capture skipped`, change the passwords of accounts opened then.

## Upgrading from 0.51: other values

- The credential headers of a request read `***` whichever action sends it.
- A failed run of a computed table recorded before the upgrade shows no error text. Read its next run.
- Console search finds a run by its automation's name and status. To search errors, use the box of the **Runs** page.
- Over MCP, a filter on an error shown as `***` answers no row. Filter on `status` or `error_code`.
- Switching a trigger to `history: none` removes no run already recorded, as in 0.51. They leave when the window ends.

## Upgrading from 0.51: replays and waits

- A replayed step that needs a value shown as `***` fails with `Not run: it reads a value, such as a password, that is not kept in the history: start the automation again`.
- After an approval or a delay, later steps read the real values.
- Run again, a failure automation of an older run can fail: the error it was sent holds a hidden value. Read the original run.
- A long wait whose automation, step, loop or branch was renamed or removed is cancelled. Let it end before you rename, or trigger it again.

## Prove it live

Open an account through your automation: the person receives her password, and the run's page shows `***`.

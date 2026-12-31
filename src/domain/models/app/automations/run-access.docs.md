# Who May Read a Run

> Who may read, replay and cancel an automation run, what an approver sees of it, and what a run keeps after an account is erased.

Use when the person asks: "can members see the automation runs?", "the approver shouldn't see salaries in the run", "a customer asked us to erase her data, what about the runs?", "why does the run show null?".

## Operation

No operation ships for this: it follows the rules below.

## Config

```bash
curl -fsS 'https://<app>/api/automations/runs/7f3c9a'   # admin: everything; starter or named approver: her view; others 404
```

## Constraints

- An admin reads, replays and cancels every run. So does the person who started a run by hand (a manual trigger, a button, a `session` webhook), and an approver the run's request names.
- With `auth.passkeys.requireForAdmin` on, an admin's password session or API key reads as anyone else: the runs she started by hand and those whose approval names her, `all-admins` included.
- Anyone else signed in gets `404`; a caller with no session `401`.

## Constraints on a named approver

- A step's `output`, `error` and `logs` read `null` once the step read a table, column or row she may not read through the records API; every later step reads `null` too. Names, statuses and timings stay.
- A record or comment trigger's `triggerData` reads `null` unless she may read every column and linked record it holds.
- A person's email address reads masked (`l•••@example.com`) for anyone but an admin; the automation still uses the full address.
- A request message naming a step she may not read reads `null`. A fixed question is always shown.
- A run started by an `automation/call` or a failure handler is judged by what the calling run had read, up to 10 runs and 1 000 records back; past that, its data is withheld.

## Constraints after an erasure

- A run that touched the erased person's records, or whose trigger names her (her signed-in webhook, edit or form started it, she wrote or is mentioned in the comment, is the account or the signer it is about, or stands in a user field of the record, now or before the change), keeps its steps, statuses and timings and loses every value it captured; its detail carries `valuesErasedAt`.
- A run started by hand or a page button names her nowhere: it loses its starter, not its values.
- A run that only lists her in `threadParticipants` loses her address in every value it keeps, and nothing else: no `valuesErasedAt`, and a waiting one goes on. An undo then leaves alone a record the run wrote it in; one the run replaced it in gets its earlier value back without the address.
- Her address stays in such a run within a longer word (a file name, `mia@example.com_cv.pdf`), encoded (base64), split over two values, or beside a letter in a script other than Chinese or Japanese.
- A run handed a value by an emptied run is scrubbed too, whatever history either keeps: one started by `automation/call`, by a request to the app's own webhook, manual-trigger or page-button endpoint, or its MCP automation tools, a failure handler, and a run that kept the answer of any of them.
- A run still waiting on a delay or an approval with such values is cancelled in the erasure itself; an answer to its request is refused with `409`. One still going then, which waits only afterwards, is cancelled by the next start or daily run sweep.
- The runs whose trigger names her are emptied just after the erasure commits: one may show her values for a moment more. The next start or daily run sweep empties those a stop or an earlier erasure left.
- A run an earlier release recorded, whose automation or trigger has left the config, is found by the record's `created_by`, `updated_by` and `deleted_by`, not by its user fields.
- Values from outside the app (a webhook's request, an anonymous form) name nobody and are kept.

## Prove it live

As a member who did not start the run, `GET /api/automations/runs/<id>` answers `404`; as its named approver, the run shows with `null` in the steps that read a hidden field.

# Upgrade from 0.52: files, invitations and requests

> What an export, an import, an invitation, a purge, a list of allowed hosts or a program that calls the app finds changed in Sovrium 0.53.

Use when the person asks: "my export shows names where there were ids", "the import now refuses some rows", "the invitation says no email was sent", "my script gets a 400 since the update", "the app no longer reaches our SFTP server".

## Operation

No operation ships for this yet: run each script that calls the app once against the new version, and compare what it reads.

```bash
curl -b cookies.txt "http://localhost:3000/api/tables/orders/export?format=json"   # links stay ids
```

## Upgrading from 0.52: exports

- **A CSV or Excel export writes the name of the linked record for a link to one record**, as it did for a link to several, when the field has a `displayField`. The emailed file and a view's feed do the same. Who may not read the name still gets the key. A script that joins files on that key reads `format=json`, which keeps the id.

## Upgrading from 0.52: imports of a CSV

- **Numbers and days are read the way the file writes them**: `12,5`, `1 250,50 €`, `24/09/2026`. A value that can be read in two ways, and that nothing else in its column settles, is not guessed: its row stays out, and the report says why.
- **A checkbox column takes yes, no, x, oui, non, true, false, 1 and 0.** Any other word keeps its row out.
- **A refused value costs its own row only.** The good rows go in: import the report's file once corrected, not the whole file again.
- **An empty cell is no value**: a new record takes the field's `default`, or nothing.

## Upgrading from 0.52: invitations

- **Inviting someone answers `invitationSent: false` when no email left**, with a `link` for an administrator to pass on; a resend answers `mailed: false`. 0.52 answered that the email was sent. In an automation, the invite step gives `invitationSent: false` and no link.

## Upgrading from 0.52: the hosts the app reaches

- **`SOVRIUM_EGRESS_ALLOW_HOSTS` covers SFTP, FTP, SSH and outside database hosts.** If you set it, add every such host your configuration names, spelled as its connection spells it. Off the list, a transfer or an SSH step fails, and the tables of an outside database answer `503`.

## Upgrading from 0.52: the files of a purged record

- **Purging a record (`?purge=true`) removes the files of its `multiple-attachments` fields too**, except those another record still names, one in the trash included. A file taken out of a list before the purge stays: delete it with `DELETE /api/buckets/{bucket}/files/{key}`.

## Upgrading from 0.52: what a request gets

- **An empty text for a `required` field with no `default` answers `400`**, as when the field is left out. Send a value.
- **A table rule that reads a formula judges the value the write gives**, not the one before it. A write that made the record break its rule was saved; it is now refused, and one that puts the record right passes.
- **A view sorted by a choice whose options have a label** comes in the order the options are declared.
- **A signed document, its proof and a signature's mark open for administrators and for whoever reads the record and the field they are in.** A bucket's list leaves them out: read them from the record. An upload to a path of the engine's signing folder answers `400`: choose another.
- **A browser run's screenshots kept in the `system` bucket open for whoever may read the run.** To give them to others, name a bucket of yours in `artifacts.bucket`.

## Prove it live

Import a file of three rows, one with a wrong email: two records are added, and the report names the third and why.

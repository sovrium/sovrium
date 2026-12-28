# Closing an Organization

> The owner of a customer organisation closes it: from that moment its people and everything connected to it have no access, and no record is deleted.

Use when the person asks: "a customer is leaving, close its space", "stop access as soon as the contract ends", "why can she not delete her account?", "who closed this customer's space?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  organizations: { creation: staff } # closing needs nothing more declared
```

## The route

`POST /api/organizations/<id>/close` with `{ "name": "Harbour Office" }`, by its owner, signed in: the name typed exactly as the organisation is called. It answers the date it closed. Staff close one too (**Ending an Organization as Staff**), and so does an automation, by the step `auth/closeOrganization`.

## What ends

- Its people read and write nothing of it from their next request, on every device. A person of another organisation still has that one.
- It leaves their list, and is no longer their active one.
- Its API keys and its connected clients answer `401`; a client's refresh is refused.
- Its calendar feed addresses, its invitations still waiting and the sign-ins of a program not finished yet stop working.
- Signed links to its files answer `404`: to download, except for an administrator, and to upload.
- Its signing requests still open end `cancelled`, the closing as their reason, one being opened at that moment included: a signing link opens nothing and nobody is reminded. One everybody had signed completes, and each signer keeps her copy until her link's date.
- Its automations: none starts there any more, and a run under way, or waiting for a date or an approval, ends `cancelled` with "The organisation was closed." as its error. What it had written stays, and nobody is alerted. An automation with `organizations: all` still starts on its records and writes there: the last invoice, the notice.
- Its files in a public bucket answer `404`, in every size, except to an administrator.
- Form links to edit an answer, resume a draft or see a quiz result open nothing, as an expired one does. An administrator still opens them, to read: a change she sends answers `404`.

## Constraints

- Its owner can no longer download it once closed: see **Exporting an Organization** first.
- Every record, file and member stays as it was, but the status field of a record whose signing request ended: it becomes `cancelled`, which starts the automations with `organizations: all` following that table. A record that cannot be changed at that moment reads `cancelled` within a minute or two of becoming free, or after the next start. Administrators still read them, and `GET /api/admin/organizations?status=closed` lists it with its `closedAt`.
- Another text than its name answers `400`.
- A member, an owner of another organisation and an API key get `404`.
- Closing one already closed answers `404` to its former owner; its first date never changes.
- What it owed others goes on: a webhook delivery already queued is still sent, and the evidence of a signing request stays until its own date, even once the organisation is erased.
- No route opens it again. To delete what it holds later, see **Erasing an Organization**.
- The last owner of an open organisation cannot delete her account, nor an administrator delete it for her: `409`, naming the organisation. Her own request lists each in `organizations`. Name another owner, or close it, then delete the account: see **GDPR & Privacy**.
- The audit log keeps `organization.created` and `organization.closed`, with the person or the automation that did it. A closing whose line cannot be written fails, and the organisation stays open.

## Prove it live

Signed in as its owner, close it: the answer carries `closedAt`. `GET /api/organizations` then leaves it out, and her API key of that organisation answers `401`. Signed in as an administrator, `GET /api/admin/organizations?status=closed` lists it.

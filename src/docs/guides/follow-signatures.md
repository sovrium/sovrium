# Follow, Seal and Verify Signatures

> React to each event of a signing request, withdraw one, seal and timestamp the signed result, and keep, erase or verify its evidence.

Use when the person asks: "tell HR when the contract is fully signed", "cancel the signature request", "prove the signed PDF was not changed", "delete the signer's data after the retention period".

## Operation

No operation ships for this yet: edit the config below. It follows the `employment_contract` flow of **Collect signatures on a document**.

## Config

A `signature` trigger runs on each event. To tell the team when a contract is fully signed:

```yaml
automations:
  - name: contract-signed
    trigger: { type: signature, flow: employment_contract, event: completed }
    actions:
      - name: notify
        type: email
        operator: send
        props:
          to: hr@example.com
          subject: A contract was signed
          template: { inline: '<p>Request {{requestId}} is complete.</p>' }
          data: { requestId: '{{trigger.signature.requestId}}' }
```

## What the signer sees

The link opens the flow's page without an account. The page shows the frozen statement and a link to the document, asks for the code mailed to her, then lets her draw or type her signature. She can also decline, with a reason. An unknown, expired, used or withdrawn link shows one neutral page that names nothing of the request.

## Constraints

- `event` is one of `sent`, `signed`, `declined`, `cancelled`, `completed`, `sealed` or `expired`.
- A `signature/cancel` step withdraws a record's open request. Its optional reason goes in the evidence; the signer never sees it.
- On completion, the engine writes the signed PDF, each mark at its `placement`, and the proof file. To prove both left your server unchanged, set the organisation's seal. To anchor the evidence in time, set a timestamp authority. Both are environment variables, described in **Signing Keys**.
- The evidence is kept for `evidence.keep` after the request ends (six years with `keep: 6y`), then deleted within the hour.

## Constraints on erasing a signer before `keep` ends

- Her contact details and the values that tie her to the log go. The log still verifies.
- The signed document and the proof file keep the name she signed with until `keep` ends.
- An administrator erases the signer of any request, including one whose record is deleted.
- An operator who is not an administrator erases only on a request whose page she may open. Any other request answers as not found, and nothing is erased.
- The evidence (`…/evidence`) and the export answer a console reader only when the request's page opens for her.

## Prove it live

An administrator downloads a request's export from `GET /api/signatures/requests/<request id>/export`, and anyone holding it checks it offline:

```bash
sovrium signature verify contract-export.json
```

**Verifying a Signing Export** says what each check proves.

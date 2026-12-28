# Exporting a User's Data

> What `GET /api/account/export` returns to a signed-in user, section by section, and what it leaves out.

Use when the person asks: "a customer wants a copy of their data", "what is in the data export".

## Operation

No operation ships for this: any signed-in user calls the endpoint.

## Call it

```bash
curl -H "Cookie: <session cookie>" https://app.example.com/api/account/export > my-data.json
```

No body, no parameters; JSON back. Never a secret: no password hash, OAuth token, second-factor secret or API key.

## Constraints on the account sections

- Profile, sessions: her user and session rows.
- Linked accounts: OAuth providers and the email/password credential, with every secret removed.
- Authored records: every record she created (through any `created-by` field, whatever its column name), or that names her in a required or primary-key `user` field. Each once, with only the fields she may read.
- In an app serving customer organisations (`auth.organizations`), her own export holds the records she wrote in the open organisations she belongs to now. Those of one she left, or that closed, are only in the export an administrator makes of her. An API key naming one organisation gets no export: `404`.
- Form submissions: every submission she made. Anonymous submissions belong to nobody.
- Audit trail: entries she made, as `{ action, occurredAt, resourceType, resourceId, result }`, without metadata. Entries where she was only the target are not listed.
- `organisation`, `groups`: her organisation role and when she joined; each group she belongs to, by name. Never the other members.
- `invitations`: those she sent (address, role, status, dates) and those addressed to her (role, status, dates). Never who invited her, never a token.
- `oauthClients`: clients she registered: name, redirect addresses, date. Never a client secret.
- `grants`: each record an access grant opens to her, with its role and date. Never who granted it.

## Constraints on the AI sections

- `aiChatAttachments`: files she attached: name, size, type, conversation. Bytes download apart.
- `aiConversations`: every message on both sides, verbatim. A tool call shows only its id and name.
- `aiFacts`: what agents remember of her: fact, namespace, agent, date.
- `aiMemberUsage`: tokens she spent per agent allowance and period.
- `aiActivity`: her chat turns, and actions an agent recorded as done for her.
- `aiToolCalls`: tool calls she made through an AI client: tool, role, transport, session, outcome, error code, latency.

## Constraints on the activity sections

- `favorites`, `recentItems`: records and pages she kept or opened: kind, table, id, date. The records themselves stay behind today's permissions.
- `signatures`: from her account, with the request, flow, role, record, field, method, statement and her identification details.
- `approvalAnswers`: her answers to automation approval requests and multi-approver votes.
- `emailSuppressions`: categories her address no longer receives, why (`unsubscribe`, `bounce`, `complaint`) and since when.
- `inboundEmails`: emails an email trigger received from her verified address: subject (first 200 characters), size, date, run, attachments. Bodies are not stored.
- `activity`: each change she made to a record: action, table, record id, names of the fields written, date. Never the values.
- `comments`: table, record id, text, when written and edited, and its files in order by name, size and stored type (also in `files`). `commentReadState`: each thread she read, by table and record, and when.
- `files`: bucket, name, type, size, date of each upload. Bytes download apart. In an app serving customer organisations, her own export leaves out a file named by a record of one she left, or that closed; an administrator's lists it.

## Constraints on order and omissions

- Lists run newest first; conversation messages, signatures and received email run oldest first. Ties break by id, so two exports list the same entries in the same order.
- Left out: a field, link, count, rollup or lookup her read rules withhold (serve that access request from the console, as an admin), and tool-call arguments, inputs, outputs and errors, which describe other people's records.
- With `auth.passkeys.requireForAdmin` on, an administrator's export from a password session or an API key leaves out her conversations with an agent that holds a `computer.*` tool, or that used one in them, and what that agent remembers of her. `availableWithPasskey` names the two sections. Export again from a passkey session for the rest.
- A record of a table keyed by several fields has no `id`: it is named by its key values as a JSON array of strings, and a key field she cannot read is `null`.

## Prove it live

`my-data.json` lists her profile and her authored records.

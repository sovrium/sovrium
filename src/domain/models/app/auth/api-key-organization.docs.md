# API Key of an Organization

> What a key works in when the app serves several customer organisations, and what one held by an administrator reads and is refused.

Use when the person asks: "a key for a single client's file", "let this customer's program read its own records only", "which keys work in my organisation?", "why does my administrator key answer 404?".

## Operation

No operation ships for this yet: name the organisation in the key's `scope` when you mint it.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  apiKeys: true
  organizations: {} # each customer has its own people and records
tables:
  - name: projects
    fields: [{ name: title, type: single-line-text }]
```

```bash
curl -X POST http://localhost:3000/api/auth/api-key/create -H "Cookie: $SESSION" -H "Content-Type: application/json" \
  -d '{ "name": "Client file", "scope": { "organization": "<organization id>" } }'
```

## Constraints on every key

- A key works in exactly one organisation: the one it names, else the one its owner works in when she mints it. Choosing another later moves no key.
- Name it in `scope.organization`. An `organizationId` beside `scope` answers `400`.
- Naming one she does not belong to answers `404`, as one that does not exist. Naming any in an app without `auth.organizations` answers `400`.
- It holds an administrator too: her key reads that organisation alone, never all of them. One who belongs to none cannot mint a key: `404`.
- When its owner leaves the organisation or is removed, the key answers `401`. Joining again does not bring it back.
- `GET /api/organizations/<id>/api-keys` lists to an owner of the organisation every key working there, with its holder's address and name and never its text; `DELETE /api/organizations/<id>/api-keys/<key id>` ends one.
- Any of its people reads her own keys there with `GET /api/organizations/<id>/api-keys?holder=me`. Without `holder=me`, a member gets `404`.
- What is about its owner herself answers `404`: the copy of her data (`GET /api/account/export`) and the apps she connected (`/api/account/connected-apps`), to list, change or end. She does it signed in; a key naming no organisation does too.

## Constraints on what an administrator's key reads

- In the console it lists that organisation's form answers, assistant conversations, runs, signing requests and search results, and draws its pages for it: another's record answers `404`.
- It counts that one's people, files and records, beside the shared tables whole. The storage quota still counts every file, and a run counted without being kept (`history: minimal` or `none`) is told to nobody but staff.
- What needs attention, for it, is the banned people of that organisation and the invitations into it; findings about the app's groups are in `degraded`, as not read.
- What needs attention and `GET /api/admin/instance` never tell it of a newer Sovrium version or a security advisory: ask signed in, as an administrator.
- Who joined a connection (`GET /api/connections/<name>/users` too) names its people alone. The connection's own state and count stay the app's.

## Constraints on what an administrator's key is refused

- What tells of the whole app answers `404`: the accounts and their overview, the invitations, the roles, the groups, the organisation graph, the audit log, the room the app takes, the visits (`/api/analytics/*`), and the copy of any person's data, one of its own included.
- So does what changes the whole app: pausing an automation, a short link, joining or cutting an account everybody shares, a suppressed address, a person's groups, an invitation, a design system share, a file stored from the console, a connected client, the image cache, or making the assistants learn everything again. It retries that organisation's runs alone.
- Signed in, its owner reads and does all of these.

## Prove it live

With the key above, `GET /api/tables/projects/records` lists the projects of that organisation alone, and the id of another's answers `404`.

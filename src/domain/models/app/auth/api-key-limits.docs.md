# API Key Limits

> Mint a key for one job: only some records, or only some automations, and what stops it.

Use when the person asks: "a key that may only push on that one app", "let our robot start this one automation and nothing else", "this program must see one project and no other".

## Operation

No operation ships for this yet: give the limits in the key's `scope` when you mint it.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  apiKeys: true
tables:
  - name: projects
    fields: [{ name: title, type: single-line-text }]
automations:
  - name: publish-draft
    trigger: { type: webhook, method: POST }
    actions:
      - {
          name: answer,
          type: webhook,
          operator: response,
          props: { body: { startedBy: '{{trigger.key.name}}' } },
        }
```

```bash
curl -X POST http://localhost:3000/api/auth/api-key/create -H "Cookie: $SESSION" -H "Content-Type: application/json" \
  -d '{ "name": "Publisher", "scope": { "records": { "table": "projects", "ids": ["17"] }, "automations": ["publish-draft"] } }'
```

Any signed-in person may mint one: a limit only narrows what she already reaches. Both limits work in every app, alone or together. Where the app serves several customer organisations, a key also works in one of them: see **API Key of an Organization**.

## Constraints on records

- The key reads and changes the records it names (1 to 100, of one table), and the records whose own relationship field links to one of them. A record two links away, or in any other table, answers `404`, reads and writes alike.
- It may add a record to a linking table only when that record links to one it names. It adds none to its own table.
- A table common to every organisation stays readable, never writable.
- Batch, upsert, the list of tables and file uploads answer `404`: send one record at a time.
- On the app's pages it counts as a visitor.
- Naming a record its owner cannot read answers `400`, and no key is minted.
- Once every record it names is deleted for good, the key answers `401`. A record in the trash keeps it working.

## Constraints on automations

- The key starts only the automations it names (1 to 50), and changes nothing else. It still reads what its owner reads. Any other automation answers `404`, and over MCP is not offered.
- An unknown automation, or `automations` beside `access: "read"`, answers `400`.
- The limits follow the key into the run it starts, and into a replay of it. A step reads the key at `{{trigger.key.id}}`, `{{trigger.key.name}}` and `{{trigger.key.scope}}`.

## Prove it live

With the key above, `GET /api/tables/projects/records` lists record 17 alone, and `GET /api/tables/projects/records/18` answers `404`.

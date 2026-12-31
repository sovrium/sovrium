# Database Secrets

> **Feature Area**: Tables — PostgreSQL objects (a credential read by database functions)
> **Schema**: `src/domain/models/app/postgres/index.ts`
> **Parent story**: [`../table-advanced.md`](../table-advanced.md) (`US-TABLES-TABLE-ADVANCED`, which holds the rest of the `postgres` block); its siblings [`database-functions.md`](database-functions.md) declares the functions that read a secret and [`database-triggers.md`](database-triggers.md) the triggers, which read a secret only when it is handed to them; the variables a secret names are those of [`../../automations/environment-variables.md`](../../automations/environment-variables.md)

---

## US-TABLES-TABLE-ADVANCED-DATABASE-SECRETS: A Secret Read by Database Functions

**As a** developer,
**I want to** let the database functions some roles call, and the triggers of the records those roles write, read a credential I keep in my environment or my secret store, by its name,
**so that** SQL can sign or check a token with a key nobody wrote into the code, while no table, no backup and no other role ever holds the value.

### Configuration

```yaml
env:
  - key: DELIVERY_SIGNING_KEY
    fromStore: shipping/partner#signingKey
  - key: COURIER_SEAL_KEY

tables:
  - id: 1
    name: orders
    fields:
      - { id: 1, name: reference, type: single-line-text, required: true }
    permissions:
      read: [admin, member]
  - id: 2
    name: deliveries
    fields:
      - { id: 1, name: note, type: single-line-text, required: true }
      - { id: 2, name: seal, type: single-line-text }
    permissions:
      read: [admin, member]
      create: [admin, member]

postgres:
  functions:
    - name: delivery_token
      arguments:
        - { name: order_ref, type: text }
      returns: text
      language: plpgsql
      call: [admin, member]
      body: |
        DECLARE
          signing_key text := current_setting('sovrium_secret.delivery_key', true);
        BEGIN
          IF coalesce(signing_key, '') = '' THEN
            RAISE EXCEPTION 'Only the delivery team can make a delivery link.';
          END IF;
          RETURN encode(sha256(convert_to(signing_key || ':' || order_ref, 'UTF8')), 'hex');
        END
    - name: seal_delivery
      returns: trigger
      language: plpgsql
      body: |
        DECLARE
          seal_key text := coalesce(current_setting('sovrium_secret.seal_key', true), '');
        BEGIN
          NEW.seal := CASE WHEN seal_key = '' THEN NULL
            ELSE encode(sha256(convert_to(seal_key || ':' || NEW.note, 'UTF8')), 'hex') END;
          RETURN NEW;
        END
  triggers:
    - {
        name: deliveries_seal,
        table: deliveries,
        timing: before,
        events: [insert],
        function: seal_delivery,
      }
  secrets:
    - name: delivery_key
      env: DELIVERY_SIGNING_KEY
      roles: [member]
    - name: seal_key
      env: COURIER_SEAL_KEY
      roles: [member]
      triggers: true
```

A member calling `POST /api/database-functions/delivery_token` with `{ "order_ref": "SO-1042" }` receives the token the delivery partner checks, computed from the key in the store; an admin calling the same function reads an empty key and is answered the function's sentence. The key is in no table, no function's text and no backup.

**How the value travels.** Each call runs in a transaction of its own. Before the function runs, Sovrium sets `sovrium_secret.<name>` for that transaction, as a bound value, for every declared secret: the value when `roles` lists the caller's role, an empty string otherwise. The setting ends with the transaction, and the call's connection is closed after it.

**Triggers, when the secret says so.** A secret with `triggers: true` is also handed to the database triggers of a write made through the records API (a session or an API key) for a caller whose role `roles` lists, in that write's transaction, the same way. A trigger on `deliveries` can then seal each delivery a member records with `seal_key`. Every other write reads no value in its triggers: a caller of another role, a form submission, an automation's run, an MCP tool, a seed or import, and a write made directly in the database. A secret without `triggers: true` is never handed to a trigger.

**Who reads it.** The function a listed role calls, and every function it calls; with `triggers: true`, the triggers of that role's records API writes. Nobody else: a call for another role reads an empty string; the console and the admin API read nothing; nothing is recorded in the database. Sovrium does not read what a function returns or what a trigger stores, so a function returning the secret, a trigger raising it in its sentence or copying it into a field, hands it on: return and store what you compute from it.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                                                    | Status |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-DATABASE-SECRETS-001 | An app declaring a database secret is refused on SQLite by `sovrium validate` with the sentence of the `postgres` block, and validates on PostgreSQL                                                                                         | ✅     |
| APP-TABLES-DATABASE-SECRETS-002 | A function called by a role the secret lists computes from the value it reads by the secret's name: the answer is the digest of the environment's value                                                                                      | ✅     |
| APP-TABLES-DATABASE-SECRETS-003 | The same function called by a role the secret does not list reads an empty string, and so does a function reading the setting directly                                                                                                       | ✅     |
| APP-TABLES-DATABASE-SECRETS-004 | A helper function no role calls reads the value when a listed role's function calls it, and an empty string when an unlisted role's function does                                                                                            | ✅     |
| APP-TABLES-DATABASE-SECRETS-005 | A function returning the secret itself answers it to a caller of a listed role, as the declaration grants, and an empty string to any other                                                                                                  | ✅     |
| APP-TABLES-DATABASE-SECRETS-006 | After calls, no table of the database, Sovrium's own included, no function's text, no stored setting and no other database session holds the value                                                                                           | ✅     |
| APP-TABLES-DATABASE-SECRETS-007 | A function failing on the value answers 500 with neither the value nor the database's message, a sentence it raises with the value reaches its listed caller, and the server's output never holds the value, notices included                | ✅     |
| APP-TABLES-DATABASE-SECRETS-008 | The admin API's environment and configuration reads name the secret and its variable and never hold the value                                                                                                                                | ✅     |
| APP-TABLES-DATABASE-SECRETS-009 | `sovrium validate` refuses a secret naming an undeclared variable, a variable that may be unset, one Sovrium reads for its own access, an undeclared role or one that calls no function, a bad name and a name declared twice                | ✅     |
| APP-TABLES-DATABASE-SECRETS-010 | A secret read from the store follows it with no restart: with no cache the next call reads a changed value, and a store holding no such key refuses the call with 500, logged with the secret's name and never the store token               | ✅     |
| APP-TABLES-DATABASE-SECRETS-011 | After a restart, a changed environment value is read, a role removed from `roles` reads an empty string, and a secret removed from the file reads nothing                                                                                    | ✅     |
| APP-TABLES-DATABASE-SECRETS-012 | A trigger reads no secret that is not handed to triggers, and a trigger setting a secret's name for its session through a name it builds while it runs refuses its own write                                                                 | ✅     |
| APP-TABLES-DATABASE-SECRETS-013 | A function copying the value into a session setting, under any name, leaves nothing that a later call of another role reads                                                                                                                  | ✅     |
| APP-TABLES-DATABASE-SECRETS-014 | A trigger reads a secret handed to triggers on a write the records API makes for a caller of a listed role, by session or by API key, and seals the record with it, while the value stays in no table and no function's text                 | ✅     |
| APP-TABLES-DATABASE-SECRETS-015 | The same write made through the records API for a caller of a role the secret does not list reads no value in its trigger                                                                                                                    | ✅     |
| APP-TABLES-DATABASE-SECRETS-016 | A form submission reads no value in its trigger, from a signed-out visitor or from a signed-in caller of a listed role                                                                                                                       | ✅     |
| APP-TABLES-DATABASE-SECRETS-017 | An automation's record step reads no value in its trigger, in a run a caller of a listed role started by hand and in a run a record started                                                                                                  | ✅     |
| APP-TABLES-DATABASE-SECRETS-018 | A record an MCP tool creates for a caller of a listed role reads no value in its trigger                                                                                                                                                     | ✅     |
| APP-TABLES-DATABASE-SECRETS-019 | A write made directly in the database reads no value in its trigger, and a session that sets the secret's name itself reads back only what it supplied                                                                                       | ✅     |
| APP-TABLES-DATABASE-SECRETS-020 | A trigger's refusal shows a caller of an unlisted role no value, reaches a caller of a listed role as written, and a failure on the value answers 500 holding neither the value nor the database's message                                   | ✅     |
| APP-TABLES-DATABASE-SECRETS-021 | A trigger copying the value into its session under the secret's own name leaves nothing that a later write on that connection reads                                                                                                          | ✅     |
| APP-TABLES-DATABASE-SECRETS-022 | `sovrium validate` refuses a secret handed to triggers in an app that declares none, and accepts a role that calls no function for a secret handed to triggers                                                                               | ✅     |
| APP-TABLES-DATABASE-SECRETS-023 | Every records API write hands the value to the triggers of a caller of a listed role and none to another's: an update, a batch update, a batch create, an upsert, a deletion to the trash and a restore, one record at a time and in a batch | ✅     |
| APP-TABLES-DATABASE-SECRETS-024 | A trigger failing on the value, or raising a sentence holding it, on a batch deletion to the trash leaves a log line naming the trigger and the code, and the server's output holds neither the value nor the database's message             | ✅     |
| APP-TABLES-DATABASE-SECRETS-025 | Work a listed caller's records API write starts in the background reads no value in its trigger: the record an automation writes for her record is unsealed                                                                                  | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/postgres/secrets/secret.ts` (the shape), read under `postgres.secrets` by `src/domain/models/app/postgres/postgres.ts`; the variable it names is an `env` entry (`src/domain/models/app/env/env.ts`)
- **Specs**: `specs/tables/table-advanced/database-secrets.spec.ts`
- **Inspiration**: Supabase Vault (secrets kept for SQL, read through `vault.decrypted_secrets`, the key held outside the database's stored state). Sovrium keeps the value outside the database altogether and hands it to the one transaction that needs it.
- **Out of scope**: a secret read by a trigger on a road other than the records API (a form, an automation's run, an MCP tool, a seed or import, direct SQL: these roads carry no caller whose role the declaration can fence, or keep their answers where others read them); creating or changing a secret from SQL (the file and the store do that); a per-function list of readers (the setting belongs to the call's transaction, so the database could not hold a helper to it)
- **Writes that hand no value**: an import, a duplicate, a restore from a record's history, a sheet edit and a button

---

## Coverage Summary

| User Story                                | Title                               | Spec Count | Status   |
| ----------------------------------------- | ----------------------------------- | ---------- | -------- |
| US-TABLES-TABLE-ADVANCED-DATABASE-SECRETS | A Secret Read by Database Functions | 25         | Complete |
| **Total**                                 |                                     | **25**     |          |

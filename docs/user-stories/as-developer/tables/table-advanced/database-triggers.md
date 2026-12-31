# Database Triggers

> **Feature Area**: Tables — PostgreSQL objects (row triggers running declared functions)
> **Schema**: `src/domain/models/app/postgres/index.ts`
> **Parent story**: [`../table-advanced.md`](../table-advanced.md) (`US-TABLES-TABLE-ADVANCED`, which holds the rest of the `postgres` block); its sibling [`database-functions.md`](database-functions.md) declares the functions a trigger runs

---

## US-TABLES-TABLE-ADVANCED-DATABASE-TRIGGERS: Database Triggers on Insert and Update

**As a** developer,
**I want to** attach a PL/pgSQL function I declare in the `postgres` block to one of my tables, to run before or after a record is inserted or updated,
**so that** the database itself normalises, derives or refuses a value on every write, the ones made by direct SQL included, without giving that logic a way to read or change anything but the record it is fired for.

### Configuration

```yaml
postgres:
  functions:
    - name: normalise_contact
      returns: trigger
      language: plpgsql
      body: |
        BEGIN
          NEW.email := lower(trim(NEW.email));
          IF NEW.email NOT LIKE '%@%' THEN
            RAISE EXCEPTION 'A contact needs an email address with an @.';
          END IF;
          RETURN NEW;
        END
    - name: keep_paid_invoices
      returns: trigger
      language: plpgsql
      body: |
        BEGIN
          IF OLD.status = 'paid' AND NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
            RAISE EXCEPTION 'A paid invoice stays in the books: credit it instead of deleting it.';
          END IF;
          RETURN NEW;
        END
  triggers:
    - name: contacts_normalise
      table: contacts
      timing: before
      events: [insert, update]
      function: normalise_contact
    - name: invoices_keep_paid
      table: invoices
      timing: before
      events: [update]
      function: keep_paid_invoices
```

A contact created through the API with `"  Ana@Example.COM "` is stored, and answered, as `ana@example.com`; one with no `@` is answered `400` with the trigger's sentence and nothing is stored.

**Deleting is an update.** Deleting a record moves it to the trash, which stamps its deletion time: an update trigger sees `NEW.deleted_at` set and may refuse it, as `invoices_keep_paid` does. A record deleted for good is an erasure, which no trigger may stop, so `delete` and `truncate` are not events.

**The fence.** A trigger runs as a database role Sovrium creates, which reads no table and writes none, Sovrium's own included: it sees its record (`NEW`, `OLD`, `TG_OP` and the other `TG_*` values) and nothing else. A `before` trigger runs before Sovrium's own triggers, so a formula is computed from what it stored and Sovrium's guards judge the record as it left it. Anything it would leave past the write, a session setting, a temporary table or a large object, refuses the write; an advisory lock it takes is released.

**When to use which.** A table rule refuses a write with a sentence, never changes the record, runs on SQLite too, and is judged by Sovrium, so a write made by direct SQL does not meet it. A record automation runs after the write, can write other tables and reach other services, and can neither change what the write stored nor refuse it. A database trigger runs inside the write, on PostgreSQL only, can change the record or refuse it, meets every write including direct SQL, and touches nothing but that record.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                                           | Status |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-DATABASE-TRIGGERS-001 | An app declaring a database trigger is refused on SQLite by `sovrium validate` and by a start, with the sentence of the `postgres` block, before any table is created                                                                               | ✅     |
| APP-TABLES-DATABASE-TRIGGERS-002 | A `before` trigger changes the record before it is stored, on a create, an update, a batch, an upsert and an insert made by direct SQL in the database, and the API answers the record as stored                                                    | ✅     |
| APP-TABLES-DATABASE-TRIGGERS-003 | A trigger's raised sentence refuses the write with a 400 carrying that sentence alone, cut at 500 characters, and nothing is stored, nor anything of the batch it was part of                                                                       | ✅     |
| APP-TABLES-DATABASE-TRIGGERS-004 | Deleting a record to the trash and restoring it are updates an update trigger sees and can refuse, while an admin's permanent delete of the same record is not stopped                                                                              | ✅     |
| APP-TABLES-DATABASE-TRIGGERS-005 | `sovrium validate` refuses a trigger on delete or truncate, on a table or a function the app does not declare, running a function that is not a PL/pgSQL trigger function or takes arguments or a call, and a trigger function no trigger names     | ✅     |
| APP-TABLES-DATABASE-TRIGGERS-006 | A trigger reading another table of the app, one of Sovrium's own tables or a declared function reads nothing: the write is answered 500 naming no table and no SQL, nothing is stored, and the log names the trigger                                | ✅     |
| APP-TABLES-DATABASE-TRIGGERS-007 | A trigger writing another table, updating its own table, creating a table or drawing a sequence number writes nothing: the write is answered 500 and every table is as it was                                                                       | ✅     |
| APP-TABLES-DATABASE-TRIGGERS-008 | A failure in a trigger that is not its raised sentence, a division by zero or a field the table lacks, is the internal-error answer and never a 400 blaming the writer, and nothing is stored                                                       | ✅     |
| APP-TABLES-DATABASE-TRIGGERS-009 | A trigger that sets a session setting, creates a temporary table or a large object refuses its own write and leaves none of it on the connection, and an advisory lock it takes is released when the write ends                                     | ✅     |
| APP-TABLES-DATABASE-TRIGGERS-010 | A `before` trigger runs before Sovrium's own: a formula is computed from the value the trigger stored, and the creation time stays as stored whatever the trigger sets                                                                              | ✅     |
| APP-TABLES-DATABASE-TRIGGERS-011 | An `after` trigger sees the record as stored, its formula included, cannot change it, and can refuse the write                                                                                                                                      | ✅     |
| APP-TABLES-DATABASE-TRIGGERS-012 | Sovrium's own upkeep does not fire a declared trigger: an account erasure sheds the person from records whose trigger refuses every update, and a formula added at a restart is filled in on such records                                           | ✅     |
| APP-TABLES-DATABASE-TRIGGERS-013 | Triggers follow the file across restarts: a changed body or event list applies, a renamed or removed trigger is gone with its function, role and schema, an unchanged start changes nothing, and a trigger dropped or disabled by hand is put back  | ✅     |
| APP-TABLES-DATABASE-TRIGGERS-014 | A trigger slower than the request's statement timeout is stopped with the write, nothing is stored, and the next write answers normally                                                                                                             | ✅     |
| APP-TABLES-DATABASE-TRIGGERS-015 | A database role that cannot create roles stops the start of an app declaring triggers, with the sentence saying what it needs, while the same app without triggers starts                                                                           | ✅     |
| APP-TABLES-DATABASE-TRIGGERS-016 | A trigger role given by hand a read of a table stops the start, naming the role and the table                                                                                                                                                       | ✅     |
| APP-TABLES-DATABASE-TRIGGERS-017 | A notification a trigger sends on Sovrium's own channel is dropped and logged, and starts no work, while the notifications Sovrium's own triggers send are acted on                                                                                 | ✅     |
| APP-TABLES-DATABASE-TRIGGERS-018 | A record value holding quotes, a semicolon and SQL reaches the trigger as a value: it is stored as written, the trigger computes from it, and nothing else runs                                                                                     | ✅     |
| APP-TABLES-DATABASE-TRIGGERS-019 | A trigger that sets one of Sovrium's own settings through a name it builds while it runs refuses its own write like one naming it, and later writes still fire the trigger and read neither value                                                   | ✅     |
| APP-TABLES-DATABASE-TRIGGERS-020 | A function a trigger runs is created volatile: `sovrium validate` refuses one declared stable or immutable with the sentence saying so, accepts one declared volatile or with no volatility, and the database holds every trigger function volatile | ✅     |
| APP-TABLES-DATABASE-TRIGGERS-021 | A failure inside a trigger on a batch deletion to the trash leaves a log line naming the trigger and the code: the log holds neither the database's message, nor a value it quotes, nor a sentence the trigger raised                               | ✅     |
| APP-TABLES-DATABASE-TRIGGERS-022 | A trigger raising with the code of Sovrium's own guard is answered 500 and logged as a failure inside that trigger, by its name and code and never with its sentence, while the guard's own refusal still logs the guard's line                     | ✅     |
| APP-TABLES-DATABASE-TRIGGERS-023 | A session advisory lock a trigger takes before it refuses its own write is released by the next write on that connection: no session of the server holds it afterwards                                                                              | ✅     |
| APP-TABLES-DATABASE-TRIGGERS-024 | A trigger role given by hand a write of a table, or the right to create objects in a schema, stops the start, naming the role and what it can do                                                                                                    | ✅     |
| APP-TABLES-DATABASE-TRIGGERS-025 | An admin's permanent delete of a record is not stopped by a trigger on a table linked to it: the link is emptied and the linked record is otherwise as it was                                                                                       | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/postgres/triggers/trigger.ts` (the shape), read under `postgres.triggers` by `src/domain/models/app/postgres/postgres.ts`; the functions a trigger runs are `postgres.functions` (`src/domain/models/app/postgres/functions/function.ts`)
- **Specs**: `specs/tables/table-advanced/database-triggers.spec.ts`
- **Inspiration**: Supabase's database triggers (`CREATE TRIGGER … EXECUTE FUNCTION`, PL/pgSQL trigger functions receiving `NEW` and `OLD`), and PostgreSQL's own rules: row triggers of one event fire in the order of their names, a `BEFORE` row trigger may change or refuse the row, an `AFTER` one may only refuse it
- **Out of scope**: statement-level triggers, triggers on delete or truncate (a record is trashed by an update and erased by Sovrium alone), and a trigger that writes another table, which is an automation's job
- **Unit contracts**: what an error report holds for a failure inside a trigger (the trigger's name and the code, no cause) in `src/infrastructure/telemetry/error-reporter.test.ts`; one report, with its request, for a failure the API answers, in `src/presentation/api/runtime/error-sanitizer-log.test.ts` and `src/presentation/api/runtime/run-effect.test.ts`; a failure wrapped nine times still read as the trigger's, in `src/domain/errors/declared-trigger-error.test.ts`; the settings scan reading a bare `sovrium.` prefix, in `src/infrastructure/database/schema/postgres-triggers-ddl.test.ts`
- **A seed reset** deletes records, and its deletes reach update triggers through an emptied link

---

## Coverage Summary

| User Story                                 | Title                                  | Spec Count | Status   |
| ------------------------------------------ | -------------------------------------- | ---------- | -------- |
| US-TABLES-TABLE-ADVANCED-DATABASE-TRIGGERS | Database Triggers on Insert and Update | 25         | Complete |
| **Total**                                  |                                        | **25**     |          |

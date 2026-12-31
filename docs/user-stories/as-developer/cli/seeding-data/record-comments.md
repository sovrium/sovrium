# A Seed Folder Carries Comment Threads

> **Feature Area**: CLI - `sovrium seed` writing the comment threads of seeded records (`seed/comments.yaml`)
> **Parent story**: [US-CLI-SEEDING-DATA](../seeding-data.md)
> **Source**: `src/domain/models/seed/seed-comments.ts` (the file's shape), `src/cli/commands/seed/comments.ts` (the write road)
> **E2E Specs**: `specs/cli/seeding-data/record-comments.spec.ts` **Decision**: DEC-1819

---

## Overview

A demo or a template shows a record page with its conversation: a question on an order, the answer under it, a note from the app. A seed folder may hold a `comments.yaml` beside its table files. It names the record each thread belongs to by the same `@<table>.<key>` reference a link field uses, and the accounts that wrote each comment by the same `@user:<email>` a `user` field uses. Comments are written after every table, so any seeded record can carry a thread.

```yaml
# seed/comments.yaml
comments:
  - record: '@orders.ord-1043'
    thread:
      - content: Can this ship before Friday?
        author: '@user:camille@shop.example'
        at: '{{today-2d}}'
        replies:
          - content: Yes, it leaves on Thursday.
            author: '@user:ines@shop.example'
      - content: Shipped with Colissimo, tracking sent.
```

- **`content`** is the comment's text, 1 to 10,000 characters.
- **`author`** names an account. Left out, the comment is the app's own, drawn under the app's name as a comment an automation writes is.
- **`at`** is when it was written, in the relative-date tokens every seed file reads. Left out, it is the run's own instant. Comments with no `at` keep the order they are listed in.
- **`replies`** go one level deep, as a thread does.

---

## US-CLI-SEEDING-DATA-RECORD-COMMENTS: A Seed Folder Carries Comment Threads

**As a** template author seeding a demo,
**I want to** write the comment threads of my seeded records in the seed folder,
**so that** every reset opens on record pages that already hold their conversation.

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                                                                                       | Status |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-SEED-COMMENTS-001 | A thread in `seed/comments.yaml` is written on the record it names, each comment with its text and its date, and a reply under the comment it answers, on SQLite and PostgreSQL | ✅     |
| CLI-SEED-COMMENTS-002 | A comment naming its author is written as that account's; a comment naming none is the app's, with no account and no guest name                                                 | ✅     |
| CLI-SEED-COMMENTS-003 | A thread naming a record the seed does not hold exits 1, naming the file, the thread and the reference, and writes nothing, rows included                                       | ✅     |
| CLI-SEED-COMMENTS-004 | A replay leaves a record that already holds a comment untouched, a deleted comment included: no comment is written twice                                                        | ✅     |
| CLI-SEED-COMMENTS-005 | A comment whose author names no account exits 1, naming the file, the thread and the email, and writes nothing                                                                  | ✅     |

### What a seed writes, and what it does not

- **Once per record.** A record whose thread already holds a comment, live or deleted, is left untouched in every mode. A seed cannot tell a comment a person wrote on the demo from one it wrote itself, and it never deletes a person's words to rewrite its own; a reset (`--mode reset`) clears comments with the rest, so the next run writes the thread again.
- **Refused before anything is written.** An unknown record, account or date stops the run with the file, the thread and the reference, exactly as an unknown link or `@user:` does in a table file.
- **Quietly.** A seed is the operator setting up data: it sends no notification and starts no automation, as a seeded row does not.
- **Not covered**: mentions in a seeded comment's text, attachments, and moderation states other than published.

### Implementation References

- **File shape**: `src/domain/models/seed/seed-comments.ts` (`SeedCommentsFileSchema`, `isSeedCommentsFile`), exported from `src/domain/models/seed/index.ts`
- **Loading**: `src/cli/commands/seed/load.ts` (`comments.yaml` is read beside `users.yaml`, not as a table)
- **Writing**: `src/cli/commands/seed/comments.ts`; the comment rows are `system.record_comments` (`system_record_comments` on SQLite)
- **Account references**: `src/application/use-cases/seed/seed-checks.ts`, `src/domain/models/seed/references.ts`
- **Reset**: `src/infrastructure/database/seed-reset-clear.ts` clears `record_comments`
- **Parent story**: [`seeding-data.md`](../seeding-data.md)

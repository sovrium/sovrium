# Rebuilding the AI Knowledge Index

> Re-embed your knowledge documents and your agents' knowledge tables from the command line, with no server running and no account needed.

Use when the person asks: "the assistant doesn't know about the new returns policy", "I added documents, make the AI read them", "rebuild what the agent searches", "the support agent gives old answers from the FAQ table".

## Operation

The person's AI runs, in the project folder:

```console
$ sovrium reindex
  Indexed document opening-hours.md: 1 chunk
  Indexed document returns-policy.txt: 1 chunk
  Indexed table faq for agent support-agent: 2 chunks

  Knowledge index rebuilt: 4 chunks
```

`Usage: sovrium reindex [config]`. It works on a stopped app and on an app with no `auth`. It reads what the server would read: the config you pass or the one in the current directory, `DATABASE_URL` or the SQLite file in the data directory, the files in `AI_KNOWLEDGE_DIR` (default `./knowledge`), and the provider `AI_PROVIDER` names.

## What it rebuilds

- **Knowledge documents**, on both database engines: each file is cut into chunks and embedded, replacing its previous chunks.
- **Knowledge tables**, on PostgreSQL: every row each agent may read, from the tables the agent lists under `knowledge.tables`, is embedded again, replacing that agent's previous table chunks.
- The database is migrated first, so a fresh database works. Running it twice never duplicates a chunk.

## Constraints

- On SQLite, tables are skipped with `Table knowledge not indexed: it needs PostgreSQL (set DATABASE_URL)`. Documents are still indexed and the run succeeds. Set `DATABASE_URL` to a PostgreSQL database to index tables.
- Nothing to index: it prints `Nothing to index: no knowledge documents and no agent knowledge tables`, contacts no provider, and exits `0`.
- The AI provider cannot be reached: it prints `Error: Could not reach the AI provider (<provider>): nothing was indexed` with the provider's reason, and exits `1`. The existing index is left untouched; start the provider, then run it again.
- Exit `0`: the index was rebuilt, or there was nothing to index. Exit `1`: the config is missing or invalid, the database failed, or the provider is down.

## Prove it live

The last line reads `Knowledge index rebuilt: <n> chunks`, with one `Indexed document` line per file in `./knowledge`. Ask the agent a question only the new document answers: it now quotes it.

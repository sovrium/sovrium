# Rebuilding the AI Knowledge Index

> Re-embed your knowledge documents and your agents' knowledge tables from the command line, with no server running and no account needed.

`sovrium reindex` rebuilds what an agent searches: the documents in `AI_KNOWLEDGE_DIR` and the tables an agent lists under `knowledge.tables`. It works on a stopped app and on an app with no `auth`.

```text
Usage: sovrium reindex [config]
```

```console
$ sovrium reindex
  Indexed document opening-hours.md: 1 chunk
  Indexed document returns-policy.txt: 1 chunk
  Indexed table faq for agent support-agent: 2 chunks

  Knowledge index rebuilt: 4 chunks
```

It reads what the server would read: the config you pass or the one in the current directory, `DATABASE_URL` or the SQLite file in the data directory, the files in `AI_KNOWLEDGE_DIR` (default `./knowledge`), and the provider `AI_PROVIDER` names.

## What it rebuilds

1. **Knowledge documents**, on both database engines. Each file is cut into chunks and embedded, replacing its previous chunks.
2. **Knowledge tables**, on PostgreSQL. Every row each agent may read is embedded again, replacing that agent's previous table chunks.

The command migrates the database first, so it works on a fresh database. Running it twice never duplicates a chunk.

:::details What it prints when it cannot index

- **On SQLite**, tables are skipped with `Table knowledge not indexed: it needs PostgreSQL (set DATABASE_URL)`. Documents are still indexed and the run succeeds.
- **Nothing to index.** It prints `Nothing to index: no knowledge documents and no agent knowledge tables`, contacts no provider, and exits 0.
- **The AI provider cannot be reached.** It prints `Error: Could not reach the AI provider (<provider>): nothing was indexed` with the provider's reason, and exits 1. The existing index is left untouched.

| Exit code | Meaning                                                                        |
| --------- | ------------------------------------------------------------------------------ |
| `0`       | The index was rebuilt, or there was nothing to index                           |
| `1`       | The config is missing or invalid, the database failed, or the provider is down |

:::

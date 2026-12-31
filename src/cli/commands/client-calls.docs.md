# Typed Client Calls

> The calls of the file `sovrium client` writes: sign in, then list, read, create, change and delete records of your own tables, each answering `{ data, error }`.

Use when the person asks: "list the open tasks on my site", "save the form to the app from my front-end", "why does my site get a 404 for this record?".

## Operation

No operation ships for this: write the file (see **Call the API from Your Own Front-End**), then call it:

```bash
sovrium client app.yaml   # writes sovrium-client.ts
```

```ts
import { createClient } from './sovrium-client'

const sovrium = createClient({ url: 'https://crm.example.com' })

await sovrium.auth.signIn({ email, password })

const { data, error } = await sovrium.from('tasks').list({
  filter: { field: 'status', operator: 'equals', value: 'Open' },
  sort: 'due:asc',
  limit: 20,
})
if (error) {
  console.error(error.status, error.code, error.message)
} else {
  for (const task of data.records) console.log(task.fields.title)
}
```

## The calls

| Call                                                            | What it does                                                |
| --------------------------------------------------------------- | ----------------------------------------------------------- |
| `auth.signIn`, `auth.signUp`, `auth.signOut`, `auth.getSession` | Email and password sign-in, sign-up and sign-out            |
| `from(table).list(query)`                                       | List records, with `filter`, `sort`, `page`, `limit`, `q`   |
| `from(table).get(id)`                                           | Read one record                                             |
| `from(table).create(fields)`                                    | Create a record                                             |
| `from(table).update(id, fields, { updatedAt })`                 | Change a record; a stale `updatedAt` answers `409 CONFLICT` |
| `from(table).delete(id)`, `restore(id)`                         | Move a record to the trash, and bring it back               |
| `from(table).createMany`, `updateMany`, `deleteMany`            | The batch routes                                            |
| `from(table).upsert(rows, { mergeOn })`                         | Update the record matching on `mergeOn`, or create one      |
| `from(table).view(viewId).list(query)`                          | List the records of a view                                  |

## Constraints

- `from()` accepts only your table names and `view()` only that table's views. `Row<'tasks'>`, `Insert<'tasks'>` and `Update<'tasks'>` type a record, a create and an update.
- Every key of `fields` is optional, since a field your role may not read is left out.
- Every call answers `{ data, error }` and never throws on a refused request.
- An API refusal: `status`, `code` (`NOT_FOUND`, `CONFLICT`, `VALIDATION_ERROR`, `UNAUTHORIZED`…), `message`, and `errors` when a `400` names fields. A record you may not read answers `404 NOT_FOUND`, like a missing one.
- A network failure: `status: 0`, `code: 'NETWORK_ERROR'`.
- No answer after 30 seconds: `status: 0`, `code: 'TIMEOUT'`. Pass `timeoutMs` to `createClient` to change the wait.
- Not in the client yet: files and buckets, realtime, search, aggregates, record history and comments. Call those routes with `fetch`; see `sovrium docs records/records-overview`.

## Prove it live

After `auth.signIn`, `await sovrium.from('tasks').list({ limit: 1 })` answers `error: null` and `data.records` holds at most one record.

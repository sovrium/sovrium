# Call the API from Your Own Front-End

> `sovrium client` writes one TypeScript file that calls your app's records API, typed from your own tables, fields and views, with nothing to install.

Run it in the project, copy the file into your React site, mobile app or script, and import it. It uses plain `fetch` and needs no package.

```text
Usage: sovrium client [config] [--output <file>] [--audience <role|all>] [--check]
```

```console
$ sovrium client app.yaml
✓ sovrium-client.ts
```

| Option                     | Effect                                                                                                           |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `--output <file>`          | Write to this file instead of `sovrium-client.ts` in the current directory, creating its directory when missing. |
| `--audience <role or all>` | Write only what that role may read, or with `all`, what a visitor who is not signed in may read. See below.      |
| `--check`                  | Write nothing. Exit 0 when the file is current, 1 when it is missing or the config changed since it was written. |

The config is checked as `sovrium validate` does; an invalid one writes nothing. The file is generated and replaced on every run. Run it again after changing a table, field or view, and run `sovrium client --check` in CI.

## Choosing the audience

A front-end's source is public, so the file names only what its audience may read. The default audience is a signed-in person with `auth.defaultRole` (`member` unless set), or a visitor on an app with no `auth`.

```bash
sovrium client --audience admin --output admin/src/sovrium-client.ts   # a back office
sovrium client --audience all                                          # a public site
```

Pass the same `--audience` to `--check`.

:::details When `--audience` is refused

A role the app does not declare exits 1, names the declared roles, and writes nothing. On an app with no `auth`, use `--audience all`.

:::

## Read and write records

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

`from()` accepts only your table names and `view()` only that table's views. `Row<'tasks'>`, `Insert<'tasks'>` and `Update<'tasks'>` type a record, a create and an update. Every key of `fields` is optional, since a field your role may not read is left out.

:::details What `error` holds

Every call answers `{ data, error }` and never throws on a refused request.

- **An API refusal**: `status`, `code` (`NOT_FOUND`, `CONFLICT`, `VALIDATION_ERROR`, `UNAUTHORIZED`…), `message`, and `errors` when a `400` names fields. A record you may not read answers `404 NOT_FOUND`, like a missing one.
- **A network failure**: `status: 0`, `code: 'NETWORK_ERROR'`.
- **No answer after 30 seconds**: `status: 0`, `code: 'TIMEOUT'`. Pass `timeoutMs` to `createClient` to change the wait.

:::

## Credentials

In a browser, the client sends the session cookie and `url` defaults to the page's address. For a front-end on another origin, such as a Vite dev server on `http://localhost:5173`, set `SOVRIUM_CORS_ORIGINS` on the server to that origin.

On a server, pass an API key. It travels in `x-api-key` and acts with its creator's role:

```ts
const sovrium = createClient({
  url: process.env.SOVRIUM_URL,
  apiKey: process.env.SOVRIUM_API_KEY,
})
```

`createClient` throws when given an API key in a browser or React Native, before any request. Use the session cookie there.

Not in the client yet: files and buckets, realtime, search, aggregates, record history and comments. Call those routes with `fetch`; see `sovrium docs records/records-overview`.

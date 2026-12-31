# `sovrium library add <provider>/<operation>` — Install the Endpoints of a Service One by One

> **Feature Area**: CLI - Library
> **Commands**:
>
> - `sovrium library add <provider>/<operation>… [--dry-run] [--into <config>]`
> - `sovrium library add <provider> --tag <tag> [--dry-run]`
> - `sovrium library add <provider> --all [--yes] [--dry-run]`
> - `sovrium library search <query> [--limit <n>] [--format md|json]` — operations included
> - `sovrium library show <provider>/<operation>`
>
> **Source**: `src/cli/commands/library*.ts`, the operation sets in `src/library/generated/`, their loader `src/library/manifest/operations.ts`
> **E2E Specs**: `specs/cli/commands/library-operations.spec.ts`
> **Companion Stories**: [`library.md`](./library.md) (`US-CLI-COMMANDS-LIBRARY`) — browsing and installing entries · [`../../automations/connections/operations.md`](../../automations/connections/operations.md) (`US-AUTOMATIONS-CONNECTIONS-OPERATIONS`) — what an installed operation does when an automation calls it
> **Decisions**: `docs/user-stories/decisions.md` DEC-159 (operations live on the connection) · DEC-161 (installing operations one by one)

---

## Why this exists

A connection declares the endpoints of a service it may call, as `operations`, and any automation step calls one by name (`type: connection`, `operator: call`). For six services the binary ships every endpoint the vendor publishes, generated from its own API description. HubSpot and Pennylane ship no generated set, because their vendors' API descriptions may not be redistributed: their connections carry a hand-written starter operation, like the curated connections below. Nobody wants all of Stripe's in their config, and nobody should have to copy one by hand.

`library add <provider>/<operation>` installs exactly the endpoints an app uses, into the connection that will call them. The operation lands in the connection's OWN fragment — `library/connection/<provider>.yaml`, the file `library add connection/<provider>` wrote — because an operation is a fact of the connection: it is called with the connection's credentials against the connection's `baseUrl`. There is no second file to wire.

---

## US-CLI-COMMANDS-LIBRARY-OPERATIONS: Install Individual Service Operations

**As a** developer connecting my app to a service,
**I want to** install one endpoint of that service — or a group of them — into my connection with one command, and find it by searching,
**so that** my config declares exactly the endpoints my automations call, each verified against the vendor's own API description, without copying method, path and parameters by hand.

### Installing

- **The id is `<provider>/<operation>`**, where the provider is the slug of the connection entry the set belongs to (`lemlist` belongs to `connection/lemlist`) and the operation is its name in the set (`lemlist/get-campaigns`). Several ids may be given at once.
- **The connection comes first.** If the config does not define the provider's connection, `add` installs `connection/<provider>` exactly as `library add connection/<provider>` would — fragment, `$ref` line, variable names in `.env.example` — and then adds the operations to it.
- **The operation is written into the connection's fragment**, appended to its `operations` list verbatim — method, path, parameters, pagination — as the set declares it. The config itself gains no line: the connection is already wired.
- **Only a fragment the library wrote is edited.** Before editing it, `add` checks that its bytes are exactly what the library would write for that connection and the operations it already holds. A fragment the operator changed — a comment, a renamed operation, another credential — is never rewritten: `add` prints the operation to paste under `operations` and exits 0, leaving the file byte-identical. The edit is guarded by the SHA-256 of the bytes read, like the config write of `US-CLI-COMMANDS-LIBRARY`.
- **Re-adding is a no-op.** An operation the fragment already declares identically changes nothing and exits 0, saying so.
- **The result is decoded before it is written**, through the same whole-config judgement as every install: a fragment that would not decode is not written.
- `--tag <tag>` installs every operation of one group of the set (`lemlist --tag campaigns`), and only that group. An unknown tag is refused by name, listing the provider's groups.
- `--all` installs every operation of the set. Above 50 operations it asks for `--yes` and writes nothing without it, naming the count — a config holding hundreds of endpoints it never calls is a mistake more often than a choice.
- `--dry-run` prints the operations it would add and where, and writes nothing.

### Finding

- `library search <query>` also ranks operations — by name, summary, path and group — and prints them grouped by provider, each line an installable id. It prints at most 20 results; `--limit <n>` changes the cap.
- `library show <provider>/<operation>` prints one operation: method, path, summary, each parameter with where it goes, its type and whether it is required, the pagination it declares, and the vendor documentation link.

### Refusals

Every refusal exits 1, writes nothing, names what was wrong and what would have been accepted:

- an unknown provider — listing the providers that ship operations;
- an unknown operation of a known provider — pointing to `sovrium library search <provider>`;
- `--all` above 50 operations without `--yes` — naming the count.

### The manual

Each provider that ships operations has ONE article — its connection's (`sovrium docs library/connection-<provider>`) — carrying an **Operations** section: one table per group, one row per operation with its name, method, path and summary. One article per endpoint would fill the manual with near-empty pages; one per provider keeps every endpoint searchable where the connection that calls it is documented.

### Example Invocations

```bash
$ sovrium library add lemlist/get-campaigns
Wrote library/connection/lemlist.yaml — connection/lemlist, required by lemlist/get-campaigns
Wired connections in app.yaml:  - $ref: ./library/connection/lemlist.yaml
Added operation get-campaigns to library/connection/lemlist.yaml
Added to .env.example: LEMLIST_API_KEY

$ sovrium library add lemlist --tag campaigns --dry-run
Would add 16 operations to library/connection/lemlist.yaml: get-campaigns, get-campaigns-campaign-id, …
Nothing written (--dry-run)

$ sovrium library add lucca --all
Error: lucca ships 51 operations. Installing all of them adds 51 endpoints to library/connection/lucca.yaml.
  Confirm with --yes, or install a group with --tag <tag>.
```

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                            | Status |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-LIBRARY-OPS-001        | Installs the provider's connection and writes the operation into its fragment when the config has no such connection | ✅     |
| CLI-LIBRARY-OPS-002        | Appends a second operation to an installed connection fragment, leaving the operations already there in place        | ✅     |
| CLI-LIBRARY-OPS-003        | Changes nothing when the operation is already declared identically                                                   | ✅     |
| CLI-LIBRARY-OPS-004        | Never rewrites a connection fragment the operator edited, printing the operation to paste instead                    | ✅     |
| CLI-LIBRARY-OPS-005        | Refuses an unknown provider or an unknown operation by name, writing nothing                                         | ✅     |
| CLI-LIBRARY-OPS-006        | Installs every operation of one group with --tag, and only that group                                                | ✅     |
| CLI-LIBRARY-OPS-007        | Refuses --all above 50 operations without --yes, naming the count, and installs them all with --yes                  | ✅     |
| CLI-LIBRARY-OPS-008        | Prints the operations an install would add with --dry-run and writes nothing                                         | ✅     |
| CLI-LIBRARY-OPS-009        | Lists matching operations in library search grouped by provider, at most 20 unless --limit says otherwise            | ✅     |
| CLI-LIBRARY-OPS-010        | Prints one operation's method, path, parameters and documentation link in library show                               | ✅     |
| CLI-LIBRARY-OPS-011        | Carries the provider's operations, grouped by tag, in its connection's manual article                                | ✅     |
| CLI-LIBRARY-OPS-REGRESSION | A developer finds an endpoint of a service, installs it and its group into a connection, and the app still validates | ✅     |

### E2E Spec File

- `specs/cli/commands/library-operations.spec.ts`

### Implementation References

- **The sets and their loader**: `src/library/manifest/operations.ts` (`OPERATION_PROVIDERS`, `loadOperationSet`, `parseOperationId`), one gzipped set per provider in `src/library/generated/`. The contract — attachment by slug, verbatim copy, the connection entry's `baseUrl` — is ADR-035 A1.5.
- **"The library wrote this fragment"** is decidable without a new header: parse the fragment, and compare its bytes with the fragment the library renders for the connection entry plus the operations it currently lists, when every one of those is an operation of the set. Equal → edit; different → print.
- **Curated connections.** Providers without a vendor API description (Qonto, Slack, Notion, Airtable, Aircall, Circle, Google, Microsoft 365, Salesforce, Facebook, LinkedIn) ship a small hand-picked operation set inside their connection entry, installed with the connection. HubSpot and Pennylane join them: each ships one starter operation (`post-v3-objects-contacts`, `get-customer-invoices`). `library add <provider>/<operation>` resolves such an operation from the entry itself (DEC-762 G): `library add hubspot/post-v3-objects-contacts` installs the connection, and is a no-op once it is there; any other name is the unknown-operation refusal, and `--tag` and `--all` refuse a provider with no generated set. Another endpoint is declared by hand under the connection's `operations`.
- **Not in this story**: removing an operation (`library remove`), editing an `app.ts` connection fragment in place (TypeScript projects receive the operation to paste, as for every TypeScript install).

---

## Coverage Summary

| User Story                         | Title                                 | Spec Count | Status   |
| ---------------------------------- | ------------------------------------- | ---------- | -------- |
| US-CLI-COMMANDS-LIBRARY-OPERATIONS | Install Individual Service Operations | 11         | Complete |
| **Total**                          |                                       | **11**     |          |

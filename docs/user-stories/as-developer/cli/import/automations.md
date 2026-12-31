# `sovrium import` — automations

> **Feature Area**: CLI — migrate an app out of another tool: workflows from n8n, Make, Zapier and Retool
> **Schema**: `src/domain/models/import/canonical-flow.ts` (the one intermediate model), `src/domain/models/import/flow/step-mappings.ts` (one trigger and one step registry per source), `src/domain/models/import/import-report.ts` (the `automations` section)
> **E2E Specs**: `specs/cli/import/automations.spec.ts`
> **Decision**: ADR-022 amendment A14, bounds 10, 12 and 13; DEC-739, DEC-740 (real captures), DEC-758 (app steps become connections), DEC-1277 (Make data stores are reported)
> **Siblings**: [fetch](./fetch.md), [tables](./tables.md), [data](./data.md), [forms](./forms.md)
> **Status**: `[x]` Complete

---

## Overview

An n8n workflow, a Make scenario blueprint, a Zap from a Zapier Team or Enterprise export, a Retool workflow and the automations of a Baserow workspace export each become an `automations[]` entry.

```bash
sovrium import ./n8n-workflows.json --config app.yaml          # n8n export:workflow output
sovrium import ./blueprint.json --from make --config app.yaml --write
sovrium import ./zapfile.json --config app.yaml --write
```

### One graph, one registry per source

Each adapter parses its source into `CanonicalFlow` — a trigger, then a directed graph of steps — and one mapper turns that graph into Sovrium actions through the source's committed registry (`flow/step-mappings.ts`):

| Source construct                                | Sovrium                                                                                                       |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| schedule, webhook, manual, form, record trigger | `cron`, `webhook`, `manual`, `form`, `record` trigger                                                         |
| HTTP request                                    | `http/request`                                                                                                |
| if, switch, router                              | `path/branch`                                                                                                 |
| filter                                          | `filter/continue`                                                                                             |
| split in batches, iterator, looper              | `loop/each`                                                                                                   |
| wait, sleep, delay                              | `delay/wait`                                                                                                  |
| an app step the connection library covers       | `connection/call`, plus its `connections[]` entry and `env[]` name                                            |
| an app step of an app the library lacks         | `connection/call` of the connection the import's catalogue of observed apps declares, or `http/request` on it |
| an app step of an app nobody knows              | `http/request` on a connection skeleton named after the app                                                   |
| a step on the base being migrated (Airtable)    | `record/*` on the imported table                                                                              |
| JavaScript or Python code                       | a `code/runTypescript` stub keeping the original code, TODO                                                   |
| anything else                                   | a TODO quoting the step's definition                                                                          |

**Expressions** are tokenised, never evaluated: n8n `{{ $json.email }}` and `$node["Lookup"].json.id`, Make `{{1.email}}` and Zapier `{{123__email}}` become `{{trigger.data.email}}` and `{{lookup.result.id}}`. A construct the tokenizer cannot read — a JavaScript call, a ternary — is kept verbatim and reported as a TODO (`-005`).

### Every imported automation lands disabled

Each automation is written with `enabled: false`, whether or not it holds a TODO (`-002`). A migrated automation that sends an email or calls a connection must never act on the first boot against data that was just seeded, while the old tool may still be running the same flow. The report lists, for each automation, whether it was on in the source and how many TODOs it holds — `0` means it is ready to review and switch on — plus the connections to authorise and the env **names** to set. A token is never written anywhere.

Switching one on is the operator's act, and a step whose required parameter is still `{{todo.<name>}}` keeps it from being switched on: `sovrium validate` and startup both refuse an enabled automation holding a placeholder, naming the automation, the step and the parameter (`-022`; the rule itself is `APP-AUTOMATION-DEFINITION-018` to `-020`, DEC-759).

### Never importable

Notion automations and buttons, Zapier Interfaces and Webflow Logic are not imported, and the report names them under `neverImportable`: a reason states a vendor's API or export only where the pinned import contract verifies it (Notion's and Webflow's APIs return no automation definition), and otherwise says only what the import does. Airtable automations and interfaces are readable through Airtable's own MCP server, which publishes no output schema, so they are not imported: the report names them as readable through Airtable MCP and not yet imported (`-011`). Zapier exports are read from the account's JSON export file, or from a folder of one-Zap JSON files in the shape Zapier's read API returns, whose steps carry no inputs (`-013`); the Zapier read API is a partner API with no personal token, so there is no `zapier:` fetch. A Make router's routes become independent filtered branches until its fallback route is pinned. A Retool Workflows export is Transit-encoded JSON, decoded before its blocks are read; a real export is recognised without `--from`, and its JavaScript and Python blocks become TypeScript stubs reported as TODOs (`-010`). Baserow's workspace export ZIP, which holds its automations, is its primary input.

### One connection per app and per source credential

Every third-party app step lands on a `connections[]` entry that every automation using the same app and the same source credential shares (`-014`, `-016`). A library app's connection is written exactly as `sovrium library add` writes it — the same fragment under `library/connection/`, the same `$ref` line, the same env names — so running `library add` for it afterwards changes nothing (`-017`), and a config that already holds it keeps it, gaining only the operations the steps call (`-018`). An app the library lacks takes its definition from the import's catalogue of apps seen in real exports (Dropbox, Mailjet, pdfFiller, Typeform, Jotform, Webflow, Mailparser); an app nobody knows gets a skeleton whose token and base URL are env names (`-019`). Two source credentials for one app — two Gmail inboxes — become two connections, `google` and `google-2` (`-015`). A step whose export carries no inputs stays a typed `connection/call`, each required parameter a `{{todo.<name>}}` placeholder its TODO names. An app trigger becomes a webhook, and the app's connection declares the operation that registers it with the vendor (`-020`). An action the library connection lacks an operation for is an `http/request` through that same connection (`-021`).

### Inspiration

- **n8n's `export:workflow`**, Make's scenario **blueprint** and Zapier's Team **export** are the three file formats a migration can actually obtain; none of the three vendors converts the others.
- **Pipedream** shuts down Workflows on 2027-03-31, and its migration guides are hand-written per step.

---

## US-CLI-IMPORT-AUTOMATIONS: Convert My Workflows Without Running Them

**As a** developer leaving n8n, Make, Zapier or Retool Workflows,
**I want to** convert my workflows into Sovrium automations, every one switched off, with a list of what I still have to finish,
**so that** I rebuild nothing that maps cleanly, nothing fires before I have reviewed it, and the TODO list can go straight to my own AI.

### Configuration

```bash
sovrium import ./workflows.json --config app.yaml                    # preview, with the TODO list
sovrium import ./workflows.json --config app.yaml --write --report todo.json
sovrium import ./workflows.json --config app.yaml --write --prefix n8n-
```

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                                                                                                     | Status |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-IMPORT-AUTOMATIONS-001 | An n8n workflow becomes an automation with its schedule trigger and HTTP request step                                                                                                                                                         | ✅     |
| CLI-IMPORT-AUTOMATIONS-002 | Every imported automation is written disabled, including one that maps with no TODO                                                                                                                                                           | ✅     |
| CLI-IMPORT-AUTOMATIONS-003 | An n8n code node becomes a TypeScript stub keeping the original code, reported as a TODO                                                                                                                                                      | ✅     |
| CLI-IMPORT-AUTOMATIONS-004 | An n8n app node becomes a library connection call, and the report names the connection and env to set                                                                                                                                         | ✅     |
| CLI-IMPORT-AUTOMATIONS-005 | An n8n expression reading the trigger or an earlier node is rewritten to Sovrium template syntax                                                                                                                                              | ✅     |
| CLI-IMPORT-AUTOMATIONS-006 | A node no registry row maps is reported as a TODO quoting its definition                                                                                                                                                                      | ✅     |
| CLI-IMPORT-AUTOMATIONS-007 | An automation whose name the config already holds is refused, and a prefix imports it under a new name                                                                                                                                        | ✅     |
| CLI-IMPORT-AUTOMATIONS-008 | A Make blueprint maps its router, filtered routes and iterator to Sovrium control flow                                                                                                                                                        | ✅     |
| CLI-IMPORT-AUTOMATIONS-009 | A Zapier export maps its Zaps, and a Zap step with no mapping is a TODO                                                                                                                                                                       | ✅     |
| CLI-IMPORT-AUTOMATIONS-010 | A Retool workflow export maps its blocks, and a JavaScript block is a TODO                                                                                                                                                                    | ✅     |
| CLI-IMPORT-AUTOMATIONS-011 | An Airtable snapshot reports its automations as readable through Airtable MCP and not yet imported                                                                                                                                            | ✅     |
| CLI-IMPORT-AUTOMATIONS-012 | An n8n Set node and a Make Set variable become a data set step with named fields, and a later reference reads <step>.result.<name>                                                                                                            | ✅     |
| CLI-IMPORT-AUTOMATIONS-013 | A folder of one-Zap API dumps, whose steps carry no inputs, becomes disabled automations; each app step is a typed connection call with TODO placeholders and each filter a stub, every TODO naming the type it maps to and the inputs to set | ✅     |
| CLI-IMPORT-AUTOMATIONS-014 | App steps on one credential share one connection, installed as `sovrium library add` installs it, and an app the library lacks gets its catalogue connection                                                                                  | ✅     |
| CLI-IMPORT-AUTOMATIONS-015 | Two source credentials for one app become two connections, the second named with a -2 suffix and written as `sovrium library add --as` writes it                                                                                              | ✅     |
| CLI-IMPORT-AUTOMATIONS-016 | A folder of Zap API dumps shares one connection per Zapier credential across Zaps, and a step with no inputs stays a typed call whose required parameters are TODO placeholders                                                               | ✅     |
| CLI-IMPORT-AUTOMATIONS-017 | After an import, `sovrium library add` for the same connections and operations changes nothing                                                                                                                                                | ✅     |
| CLI-IMPORT-AUTOMATIONS-018 | An import into a config that already holds the library connection reuses it, adding only the operations its steps need, as `sovrium library add` adds them                                                                                    | ✅     |
| CLI-IMPORT-AUTOMATIONS-019 | A step of an app neither the library nor the catalogue knows becomes an http request on a connection skeleton named after the app                                                                                                             | ✅     |
| CLI-IMPORT-AUTOMATIONS-020 | An app trigger becomes a webhook trigger, and the app connection declares the operation that registers the webhook with the vendor                                                                                                            | ✅     |
| CLI-IMPORT-AUTOMATIONS-021 | A Zapier action whose app the library declares becomes a typed connection call, its connection written exactly as `library add` writes it                                                                                                     | ✅     |
| CLI-IMPORT-AUTOMATIONS-022 | An imported automation switched on while a required parameter is still a TODO placeholder is refused by `sovrium validate`, naming the automation, the step and the parameter, and validates once the value is set                            | ✅     |
| CLI-IMPORT-AUTOMATIONS-023 | A Make blueprint whose modules use a data store reports that store once, as data the import does not bring, saying how to bring its records in (a CSV export, then `sovrium import`)                                                          | ✅     |

### Regression Tests

| Spec ID                           | Workflow                                                                             | Status |
| --------------------------------- | ------------------------------------------------------------------------------------ | ------ |
| CLI-IMPORT-AUTOMATIONS-REGRESSION | A developer converts an n8n export into disabled automations and reads the TODO list | ✅     |

### Implementation References

- **Adapters**: one pure `CanonicalFlow` adapter per source; the Make router and filter shapes, the Zapier export and the Retool workflow JSON are checked against pinned fixtures. The Retool adapter decodes the Transit envelope first (`transit-json-service.ts`), then maps the decoded blocks (`retool-workflow-adapter-service.ts`).
- **Mapper**: `lookupTrigger` and `lookupStep` from `flow/step-mappings.ts`; a library connection target installs its `connections[]` entry and `env[]` name the way `sovrium library add` does.
- **Report**: `importReportSchema`, the `automations` section; `enabled` is always `false`.
- **Zapier** (DEC-740 addendum): an export file or a folder of one-Zap API dumps. A dump names each step's app and operation but no inputs (`withoutInputs`); a filter cannot validate without them, so it is a stub whose TODO names its registry target; an app step stays a typed call whose required parameters are `{{todo.<name>}}` placeholders (DEC-758). A form trigger whose form is not migrated becomes the `webhook` the Zap can post to (`fallback: 'webhook'`).
- **App connections** (DEC-758): the catalogue of observed apps is `flow/app-catalogue.ts` (schema), `flow/app-catalogue-rows.ts` and `flow/app-catalogue-trigger-rows.ts` (entries, each fact cited with its confirmation status). A library connection is written through the `sovrium library add` writer (`library/add-plan.ts`, `library/add-operations.ts`, `library/wire.ts`), never a second one. A step names its source credential in `CanonicalStep.credential`; the report's `automations.connections` lines carry `origin`, `reused`, `operations`, `env`, `oauthApp` and `sourceCredential`. A dump's Slack and HubSpot steps are typed calls (`-013`); only its filter stays a stub. Where a step lands is `flow/app-call-service.ts`; naming and reuse across the import are `flow/connection-service.ts`; the fragments are written by `import/write-library.ts`.
- **Make data stores**: a blueprint names a data store only by its id (`parameters.datastore` on a `datastore:*` module); its structure and records are not in the blueprint. Each store is reported once, in the `tables` domain, as `unmapped` with kind `other`, its reason naming the way in: export the store as CSV from Make and run `sovrium import <file>.csv`. The modules themselves stay TODO steps.
- **Named values** (DEC-749): an n8n Set node (`assignments`, or the older `values` groups) and a Make `util:SetVariable2` / `util:SetVariables` map to `data/set` with `fields`, one field per assignment or variable; a typed literal stays typed, a non-identifier name is written in snake_case with its references following, and an n8n dotted name nests under its first segment.

---

## Coverage Summary

| User Story                | Title                                     | Spec Count        | Status   |
| ------------------------- | ----------------------------------------- | ----------------- | -------- |
| US-CLI-IMPORT-AUTOMATIONS | Convert My Workflows Without Running Them | 23 + 1 regression | Complete |

# Make: scenario blueprints and the Web API v2

Pins the contract `sovrium import` reads to bring Make scenarios in as Sovrium automations.

- **Kind**: automations.
- **Fetch surface**: on the organisation's zone host (`https://eu1.make.com`, `eu2`, `us1`, `us2`,
  or the `make.celonis.com` zones), `GET /api/v2/scenarios?teamId=<id>` (offset paging with
  `pg[offset]` / `pg[limit]`, no total) then `GET /api/v2/scenarios/{scenarioId}/blueprint` per
  scenario, with `Authorization: Token <api-token>` (scope `scenarios:read`). Rate limit 30 (Free) to 1000
  requests per minute by plan; a 429 is plain text with `Retry-After`.
- **Offline input**: the scenario editor's "Export blueprint" `.json` file.
- **What a scenario is**: `flow[]` of `{ id, module: "app:action", version, parameters, mapper,
  metadata }`; a `builtin:BasicRouter` node nests `routes[].flow`; a `filter: { name, conditions:
  [[{ a, o, b }]] }` sits on the module it gates; mappings read `{{<moduleId>.<field>}}`.

Files:

- `facts.md`: endpoints, paging, limits, blueprint, router and filter facts with verdicts.
- `samples/list-scenarios.json`: the official SDK's `GET /scenarios` mock, extended to three items.
- `samples/get-blueprint.json`: the official SDK's blueprint mock, byte for byte.
- `samples/get-blueprint-router.synthetic.json`: a router with three filtered routes, an error
  handler, an iterator and aggregator, a variable and IML mappings, in the API envelope.
- `samples/export-blueprint.real.json`, `samples/get-blueprint.real.json`,
  `samples/list-scenarios.real.json`, `samples/error-429.real.txt`,
  `samples/error-400-page-limit.real.json`: captures from a `sovrium-fixture-*` Free-plan sandbox
  (router with a fallback route, if-else and merge, error handler); the fake server answers the
  blueprint route from the real capture. The synthetic router sample stays while
  `specs/cli/import/automations.spec.ts` reads it.
- `reference/`: the SDK's blueprint types, the make-skills filter and router notes (MIT).

Page contracts: None: this vendor has no page contract.

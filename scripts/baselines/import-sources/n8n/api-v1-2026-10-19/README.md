# n8n: workflow JSON and the public REST API (v1)

Pins the contract `sovrium import` reads to bring n8n workflows in as Sovrium automations.

- **Kind**: automations.
- **Fetch surface**: `GET <instance>/api/v1/workflows` (cursor pagination: `limit` up to 250,
  `cursor` from the previous `nextCursor`, `null` on the last page) and
  `GET <instance>/api/v1/workflows/{id}`, authenticated with the `X-N8N-API-KEY` header. The
  instance URL is the user's own (`https://<name>.app.n8n.cloud` on Cloud, any host self-hosted).
- **Offline input**: the `n8n export:workflow --all --output <file>` file (a JSON array) or the
  `--separate` / `--backup` directory (one workflow object per `<id>.json`).
- **What a workflow is**: `nodes[]` (`type` + `typeVersion` + `parameters`) and `connections`
  keyed by source node NAME; expressions are strings starting with `=` (`={{ $json.x }}`).

Files:

- `facts.md`: every format, pagination, rate-limit and node-shape fact with its verdict.
- `samples/list-workflows.synthetic.json`, `samples/get-workflow.synthetic.json`: API responses
  (no full official example exists) covering webhook, IF, Switch, Code, HTTP Request, Loop Over
  Items, Merge, credentials and both expression forms.
- `samples/ui-download-workflow.real.json`: the editor's "Export JSON" file for one workflow,
  captured from a `sovrium-fixture-*` sandbox (instance id scrubbed).
- `samples/workflow-*.synthetic.json`: one workflow per node shape (IF v2, Switch v3, HTTP Request
  v3), written here; n8n's own test workflows were read for the shape and are not copied.
- `samples/export-all-workflows.synthetic.json`: the CLI's array shape, built from two of them.

Page contracts: None: this vendor has no page contract.

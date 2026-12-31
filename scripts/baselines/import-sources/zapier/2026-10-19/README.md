# Zapier: Zap exports and the Workflow API read endpoint

Pins what `sovrium import` can read to bring Zapier Zaps in as Sovrium automations.

- **Kind**: automations.
- **Offline input** (the path to build first): the Team/Enterprise "Download my Zap workflows" or
  "Download private and shared Zap workflows" JSON, or `Zapfile.json` from any plan's "Export my
  data" ZIP. Neither format is documented by Zapier; the only description is third-party.
- **Fetch surface** (exists, deferred): `GET https://api.zapier.com/v2/zaps` with
  `Authorization: Bearer <user access token>`, OAuth scope `zap:all` or `zap:account:all`,
  offset paging (`limit`, `offset`), 60 requests per minute per IP. The token comes from an OAuth
  client Zapier issues only to a published public integration, so a user cannot paste a key.
- **Mapping syntax**: curlies `{{...}}`; field-id forms are in `facts.md` section d.

Files:

- `facts.md`: export, read API, pagination, limits and mapping facts with verdicts, and the
  corrections to the plan's matrix.
- `samples/get-zaps-v2.synthetic.json`: three Zaps in the Workflow API's documented envelope.
- `samples/zap-export.synthetic.json`: an export file in the third-party-observed shape (nodes
  keyed by step id, Paths as `BranchingAPI` + `filter` nodes), to be replaced by a real capture.

Real capture (2026-10-20): `samples/zap-export.real.json`, the Zaps-list Export Zaps download from a
sandbox account. The synthetic export stays: the import specs read it, and it carries the
mappings and filter criteria the unconfigured fixture Zaps lack.

Page contracts: None: this vendor has no page contract.

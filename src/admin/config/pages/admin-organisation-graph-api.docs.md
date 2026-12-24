# Organisation Graph API

> `GET /api/admin/organisation/graph`: who can reach what in the app, and the access findings that look wrong, worked out on every read.

Use when the person asks: "can anyone change our data without signing in", "who can read the salaries table", "list the access problems in my app", "why is this warning still counted".

## Operation

No operation ships for this yet: this is a read over HTTP with an admin session. It feeds the console's **Access** page, at `/_admin/organisation`.

```bash
curl -H 'Cookie: <admin session>' 'http://localhost:3000/api/admin/organisation/graph?node=role:member'
```

## Constraints on the body

- `nodes`: people, agents, roles, teams, everyone (the `open` node), the resources they reach and the automations. Each has an `id`, a `kind`, a `label` and `inFinding`.
- A label is what readers know a thing by: a page's title without the app's name, a role's or a team's label. A resource also has a `family` and a `familyLabel`, the family in the console's language (`Tables`, `Formulaires`). A page has its address as `detail`.
- `edges`: membership, grants with their operations, triggers, escalations and automation steps.
- `findings`, gravest first: a write reachable without signing in, data anyone can read, a person who alone joins two parts of the graph. Each has a `severity` (`critical`, `warning`, `notice`), how many people it exposes (`"unbounded"` for anyone), a sentence and its `nodes`.
- A read row rule that keeps each caller to her own rows is not reported.
- `findingsCount` and `findingsBySeverity`: the totals left to review.
- `acceptedFindings`: findings an accepted decision accepts (`decisions[].accepts`), each with `acceptedBy`, the decision's `id` and `title`. Not counted, and they mark no node.
- `exceptions`: per-field restrictions and per-row rules a grant does not show.
- `degraded`: sources that could not be read, so that part is missing. Empty when healthy.

## Constraints on reading it

- Admin-only; anyone else gets `404`. It stores nothing.
- `?node=<id>` narrows the graph to one node and what reaches it, echoed as `appliedNode`. Findings and `degraded` are not narrowed.
- An unknown node id answers `200` with an empty graph; a malformed one answers `400`.
- The MCP tool `{app}_admin_organisation_graph` answers the same body.

## Prove it live

With a table a visitor may add records to without signing in, the graph's `findings` opens on a `critical` write reachable without signing in, and `/_admin/organisation` marks it on the Map.

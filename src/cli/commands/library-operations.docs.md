# Library API Operations

> Several library connections carry their provider's API endpoints, and `sovrium library add <provider>/<operation>` declares one, a group, or all of them in your config.

Use when the person asks: "get my lemlist campaigns", "add the Trello create-card call", "give my app every campaign endpoint of lemlist".

## Operation

No operation ships for this: the person's AI runs, in the project folder:

```bash
sovrium library search campaign          # matching operations, twenty unless --limit says otherwise
sovrium library show lemlist/get-campaigns
sovrium library add lemlist/get-campaigns
sovrium library add lemlist --tag campaigns
```

- The operations are generated from the vendor's API description. `sovrium docs library/connection-<provider>` lists them all.
- `add` declares the operation under `operations` in `library/connection/lemlist.yaml`, installing the connection first if needed.
- `--tag <group>` declares a group, and `--all` every operation, asking for `--yes` past fifty.
- A hand-written connection such as `trello` takes single operations, like `trello/create-card`.

## Constraints

- An unknown group: refused, with the real ones listed.
- An operation the connection does not declare: refused, with its article's address. `--tag` and `--all` apply to generated operations only.
- An edited connection fragment is left as it is; the operations are printed for you to paste.
- Installs, refusals and `--update` of the connection itself are in **Library Installs and Refusals**.

## Prove it live

With `LEMLIST_API_KEY` declared under `env`, `sovrium library add lemlist/get-campaigns --dry-run` names what it would write, and writes nothing. Without it, the answer prints the `env` lines to add.

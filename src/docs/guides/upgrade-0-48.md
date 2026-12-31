# Upgrade to 0.48: before you restart

> What to do before a Sovrium 0.47 app first starts on 0.48, and where each 0.48 change is described.

Use when the person asks: "upgrade my app from 0.47 to 0.48", "what do I do before starting 0.48?", "validate refuses $currentUser since 0.48".

## Operation

No operation ships for this yet: run `sovrium validate app.yaml` with 0.48, fix each refusal where it points, and set the server variables below. 0.48 removes options the engine now decides itself, and refuses formulas, SQL pieces, classes and patterns it could not run safely.

```bash
AI_RAG_SIMILARITY=0.7 TRUSTED_CLIENT_IP_HEADER=CF-Connecting-IP sovrium start app.yaml
```

## Upgrading from 0.47 to 0.48: before you restart

- **On PostgreSQL, stop the old server before you start 0.48.** A 0.48 server keeps answers in memory between writes, and a 0.47 server writing the same database beside it would leave them up to five minutes old. Do not use a rolling deployment for this upgrade. A rollback stops 0.48 before the earlier version starts.
- **Decide pending agent approvals.** A request made by 0.47 may answer `not-run` once approved after the upgrade.
- **Keep the 0.47 retrieval threshold** by setting `AI_RAG_SIMILARITY=0.7`. An agent's knowledge memory now reads it from the server, 0.5 when unset.
- **Name your proxy's client-address header.** A proxy that writes the address only into `CF-Connecting-IP` or `X-Real-IP` needs `TRUSTED_CLIENT_IP_HEADER` set to that header.

## Upgrading from 0.47 to 0.48: `$currentUser`

Most keys 0.48 removes were never read, or now have one value for every app: delete the key.

| Removed                                                                                                                                                                                                                                    | Replace with                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A value naming `$currentUser` that is not a known spelling (an unknown property, a space around it, another letter case, a misspelled path, a list entry), in a row rule, a view filter, a page data-source filter or a form choice filter | One of `$currentUser.id`, `$currentUser.email`, `$currentUser.role`, `$currentUser.isUnrestricted` or `$currentUser.assignments.<table>`, spelled exactly; in a business rule, nothing (a business rule never names the person writing) |

## Prove it live

`sovrium validate app.yaml` with 0.48 prints `Valid configuration: <app name>`.

## Related reading

The rest of the 0.48 notes: **Upgrade to 0.48: table keys removed**, **Upgrade to 0.48: webhook and index keys removed**, **Upgrade to 0.48: sign-in and connection keys removed**, **Upgrade to 0.48: page head, analytics and language keys removed**, **Upgrade to 0.48: AI keys removed**, **Upgrade to 0.48: AI sampling, email trigger and health check keys removed**, **Upgrade to 0.48: automation step keys removed**, **Upgrade to 0.48: page keys removed**, **Upgrade to 0.48: grid, board and control keys removed**, **Upgrade to 0.48: live data keys removed**, **Upgrade to 0.48: search and navigation keys removed**, **Upgrade to 0.48: form keys removed**, **Upgrade to 0.48: refused formulas and patterns**, **Upgrade to 0.48: refused automations**, **Upgrade to 0.48: API, CLI and page behaviour**, **Upgrade to 0.48: automation and data behaviour**, **Upgrade to 0.48: activity trail, index and grid behaviour**.

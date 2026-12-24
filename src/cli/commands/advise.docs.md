# Reviewing an App

> List what is risky, slow or long to answer in an app with `sovrium advise`, each finding with its severity, where it is in the configuration and what to change.

Use when the person asks: "is my app safe to put online?", "check my app for problems", "why is it slow?", "fail the build when something is risky".

## Operation

No operation ships for this: the person's AI runs, in the project folder:

```console
$ sovrium advise app.yaml
HIGH  security  public-table-write
  tables.orders.permissions.create
  Any visitor, signed in or not, may create records in the table "orders".
  Fix: Set permissions.create to 'authenticated' or to a list of roles.

1 finding: 1 high, 0 medium, 0 low

superseded-index needs --database.
```

`Usage: sovrium advise [config] [--database] [--json] [--strict]`. It reads the config as `sovrium validate` does and runs a set of rules over it. It changes nothing and uses no network. Each rule is in **The Advise Rules**.

Each finding gives a rule, a category, a severity, the config path, what is wrong and what to change (`Fix:`), highest severity first. A clean config prints `No findings.`

## Config

The finding above comes from this table:

```yaml
tables:
  - name: orders
    fields:
      - { id: 1, name: reference, type: single-line-text }
    permissions:
      create: all # public-table-write: any visitor may create
      read: [admin]
```

## In CI

`sovrium advise app.yaml --json --strict`. `--json` prints only this document on standard output:

```json
{
  "findings": [
    {
      "rule": "public-table-write",
      "category": "security",
      "severity": "high",
      "path": "tables.orders.permissions.create",
      "message": "Any visitor, signed in or not, may create records in the table \"orders\".",
      "fix": "Set permissions.create to 'authenticated' or to a list of roles."
    }
  ],
  "summary": { "high": 1, "medium": 0, "low": 0 }
}
```

## Constraints

- A config that does not validate gets the validation report and exits 1.
- `--strict` exits 1 when at least one finding is high. Otherwise the command exits 0 whenever it prints a report.
- A secret finding names the path, never the value.
- Hosts are judged as written and never resolved, so the report is the same offline.
- Without `--database`, the report says `superseded-index needs --database.` once and makes no finding that needs the database.

## Prove it live

Apply the `Fix:` line, run `sovrium advise app.yaml` again: the finding is gone, and a clean config prints `No findings.`

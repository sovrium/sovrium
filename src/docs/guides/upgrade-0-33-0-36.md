# Upgrade to 0.33, 0.35 and 0.36: steps and unique fields

> What to change when a Sovrium app moves to 0.36 (`unique` enforced on existing tables), 0.34 and 0.35 (steps that now fail), or 0.33 (document steps and long waits).

Use when the person asks: "since 0.36 my app won't start: duplicate values", "file/generatePdf is refused", "my delay/wait over 90 days is refused", "a step named loop is refused".

## Operation

No operation ships for this yet: clean the data or edit the config as below.

```bash
sovrium migrate --dry-run   # with 0.36: names the duplicated rows a new unique field would stop on
```

## Upgrading from 0.35 to 0.36: unique fields

- `unique` is enforced on existing tables. A field becoming `unique` over duplicated rows stops the start. Run `sovrium migrate --dry-run` with 0.36 first, and clean the duplicates it names.

## Upgrading from 0.33 to 0.35: steps that now fail

- An invalid `BROWSER_*` variable stops the start, even with the browser off (0.35).
- A `flow/stop` with no `status` ends the run failed (0.34.3).
- A step named `loop` or `loops` is refused (0.34).

## Upgrading from 0.32 to 0.33: document steps

Two file operators move to the `document` family.

| Removed             | Replace with                                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `file/generatePdf`  | `document/generatePdf`: `template: { inline }` (or `{ asset }`, `{ key, bucket }`) and `data`, written with `output: { filename, bucket?, key?, attachTo? }` |
| `file/generateXlsx` | `document/generateXlsx`, with the same `data`, `sheets`, `columns` and `sheetName`, written with `output: { filename, key?, bucket?, attachTo? }`            |

## Upgrading from 0.32 to 0.33: long waits

Long waits move to a `cron` trigger.

| Removed                                          | Replace with                                             |
| ------------------------------------------------ | -------------------------------------------------------- |
| `delay/wait` with a `duration` over 90 days      | Use a `cron` trigger that reads the records that are due |
| `delay/webhook` with a `timeout` over 90 days    | Use a `cron` trigger that reads the records that are due |
| `delay/queue` with an `interval` over one minute | Use a `cron` trigger that reads the records that are due |

## Prove it live

`sovrium migrate --dry-run` with 0.36 names no duplicated row, and `sovrium validate app.yaml` prints `Valid configuration: <app name>`.

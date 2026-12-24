# Load and Automation Series

> The Prometheus series that show how busy a server is: requests admitted, queued and refused, automation runs, code-step workers, and the work done after an answer.

Use when the person asks: "why do users get 503 busy", "how many automations run at once", "which automation queues up", "how much database work do my automations do".

## Operation

No operation ships for this yet: set `SOVRIUM_METRICS_TOKEN` (see **Scraping Metrics with Prometheus**).

## Read one

```bash
curl -s -H "Authorization: Bearer $SOVRIUM_METRICS_TOKEN" https://books.example.com/api/metrics \
  | grep -E '^(http_admission_refused_total|automation_runs_queued_by_name)'
```

In Prometheus, `rate(http_admission_refused_total[5m])` is the rate of requests answered busy.

## Constraints on admission

- `http_admission_active`: requests the server is working on now.
- `http_admission_queued{class}`: requests waiting their turn now.
- `http_admission_refused_total{class}`: requests answered busy (`503` with `Retry-After`) since the start.
- `http_admission_refused_early_total{class}`: requests answered busy before their wait ran out, because the line could not reach them in time; also counted in `http_admission_refused_total`.

## Constraints on automations

- `automation_runs_active`: runs working now. `automation_runs_active_peak`: the most working at once since the server started.
- `automation_runs_queued`: runs waiting for a free place under their concurrency limit.
- `automation_runs_active_by_name{automation}` and `automation_runs_queued_by_name{automation}`: runs of one automation working, or waiting for a free place, now.
- `automation_code_step_workers`: code steps running now, each on its own worker. `automation_code_step_workers_peak`: the most at once since the start.

## Constraints on work after an answer

- `automation_background_in_flight`: work the server is finishing after its answer, such as a record event's automations.
- Statements and rows of that work are in `background_work_db_statements` by `kind`, those of its automation runs left out.
- Automation runs, by terminal status, are in `automation_runs_db_statements_total` and `automation_runs_db_rows_total`. Statements per skipped run is `automation_runs_db_statements_total{status="skipped"}` over the skipped runs of `automation_run_count_total`.

## Prove it live

Run an automation by hand while scraping: `automation_runs_active` rises to 1, then falls back to 0 when it ends.

## Next

- **Metrics Series**: memory, CPU, database and labels.
- **Rate Limits**: the request limits that sit beside admission.

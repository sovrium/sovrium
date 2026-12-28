# Code Read Model Limits

> The time, read and size limits of one run of a `code` read model, when a read waits or is refused with 429 or 503, and what the run history keeps.

Use when the person asks: "why does my read model answer 503?", "too many requests on the account health page", "my code read model times out", "where do I see why it failed?".

## Operation

No operation ships for this yet: the limits are the engine's; set the environment variable below to change the number of runs at once.

## Config

```bash
SOVRIUM_CODE_READ_MODEL_CONCURRENCY=8 # code runs at once; the CPU cores the server may use, at least 2, when unset
```

A `query` read model takes no slot and has none of these limits.

## Constraints on one run

- Each run has a fresh worker: 10 seconds, 100 record reads, and 10,000 rows and 4 MB in its answer.
- A run past a limit answers the reader the same `500` as a crash. The run history names the read model and the limit, for the operator.

## Constraints on waiting and refusals

- A read that finds every slot taken waits at most 2 seconds, then answers `503` with `Retry-After`. So does a read that arrives when the queue of waiting reads is full.
- One reader holds at most 4 runs at once, a visitor's address 2. A read beyond that share answers `429` with `Retry-After` at once. Visitors together hold at most half the slots.
- A refused read never ran and keeps no run in the history.

## Constraints on the run history

- A failed run answers 500 and is kept in full in the run history, under the read model's name. A read model may not share its name with an automation.
- A failure is kept once per read model, kind of failure and clock hour. A refused action, a table read outside `reads`, each limit, and an error the code threw are each a kind. In an app serving customer organisations, each organisation it was read for keeps its own, erased with it.
- A repeat within the hour keeps no new run. It adds one to the kept run's `occurrences` and moves its end time.
- A successful run is counted, never kept. A `query` read model writes nothing to the run history.

## Prove it live

Make a code read model loop past 10 seconds and read it: it answers `500`, and the run history shows one failed run under its name naming the time limit; a second read within the hour raises its `occurrences` to 2.

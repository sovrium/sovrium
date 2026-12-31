# Memory in a Small Container

> Keep a Sovrium instance inside a small container's memory limit by shrinking the page cache and sizing the heap below the limit.

Use when the person asks: "my container keeps getting killed for memory", "run Sovrium in 512 MB", "the instance runs out of memory".

## Operation

No operation ships for this yet: set the variables below where the server runs.

## Size it

```bash
export ECO_PAGE_CACHE_MAX_MB=16           # byte budget of the page cache, in megabytes
export BUN_JSC_forceRAMSize=402653184     # memory, in bytes, the heap is sized against
```

## Constraints

- On Linux the heap is sized against the container's memory limit, but the database, upload buffers and the page cache count against that limit too. Leave headroom.
- Set `BUN_JSC_forceRAMSize` below the limit.
- Under a 512 MiB limit, a cache of `16` or `32` and a `BUN_JSC_forceRAMSize` of about three quarters of the limit (`402653184`) keep the instance inside it.

## Prove it live

With `SOVRIUM_METRICS_TOKEN` set, `process_memory_rss` stays below the limit under load (see **Metrics Series**).

## Next

- **Static Page Cache**: what the page cache holds.
- **Heap Snapshots**: find what holds the memory when it keeps climbing.

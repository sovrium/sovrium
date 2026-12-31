# Heap Snapshots

> Take a snapshot of a running server's memory to find a leak, without stopping it or opening a port.

Use when the person asks: "my server's memory keeps growing", "find what is leaking memory", "take a heap snapshot".

## Operation

The command itself: `sovrium heap-snapshot`, on the machine the server runs on.

## Take one

```bash
sovrium heap-snapshot
# Heap snapshot written: /var/lib/sovrium/.sovrium/heap-snapshots/2026-12-07T09-14-03.512Z-41822.heapsnapshot
```

Under systemd, the signal does the same: `systemctl kill -s USR2 sovrium`. The file lands in `heap-snapshots/` in the data directory, readable by its owner only. Open it in Chrome's developer tools: Memory tab, Load. Compare two snapshots taken an hour apart to see what grew.

## Constraints

- It pauses the server for as long as writing takes, seconds on a large heap. Requests wait and are answered afterwards. Nothing restarts.
- A snapshot can need as much memory again as the heap. When less is left under the server's limit, the command refuses and prints both figures. `--force` takes it anyway.
- On Linux the limit is the lower of the cgroup's `memory.high` and `memory.max` (systemd's `MemoryHigh=` and `MemoryMax=`), less what the cgroup uses. Elsewhere, the memory the machine can still hand out.
- A VM or container cap Sovrium cannot see: pass it with `--memory-limit 2G`. The lower of it and the one Sovrium reads applies.
- A refusal started by the signal alone is written to the server's log.
- A snapshot holds whatever the server had in memory: records, sessions, keys. Share it only with people you would give the database to, and delete it once analysed. Sovrium never deletes snapshots for you.

## Spot a leak first

A leak shows as `runtime_heap_size` climbing across days at a steady load, with `process_memory_rss` following it toward the limit. A saturated server shows `runtime_eventloop_delay{quantile="0.99"}` rising above a few hundred milliseconds. On Linux, `rate(runtime_gc_cpu_time_total[5m])` also takes a growing share of `rate(process_cpu_time_total[5m])`.

```promql
deriv(runtime_heap_size[6h]) > 0                    # the heap keeps growing
runtime_eventloop_delay{quantile="0.99"} > 0.5      # requests are waiting
```

When the heap climbs, take a snapshot before restarting, so the cause can be found.

## Prove it live

The command prints `Heap snapshot written:` and the file's path; the file opens in Chrome's Memory tab.

## Next

- **Scraping Metrics with Prometheus**: the heap and memory series that show a leak.
- **Lifecycle Commands**: how the CLI finds the running server.

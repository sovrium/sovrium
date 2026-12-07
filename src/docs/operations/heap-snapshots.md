# Heap Snapshots

> Take a snapshot of a running server's memory to find a leak, without stopping it or opening a port.

When the memory figures show a leak, a snapshot tells you what holds the memory. Sovrium writes it into the server's data directory.

## Take one

```bash
sovrium heap-snapshot
# Heap snapshot written: /var/lib/sovrium/.sovrium/heap-snapshots/2026-12-07T09-14-03.512Z-41822.heapsnapshot
```

Under systemd, the signal does the same: `systemctl kill -s USR2 sovrium`. The file lands in `heap-snapshots/` in the data directory, readable by its owner only.

Open it in Chrome's developer tools: Memory tab, Load. Compare two snapshots taken an hour apart to see what grew.

## Before you take one

- **It pauses the server.** Writing stops the server for as long as it takes, seconds on a large heap. Requests wait and are answered afterwards. Nothing restarts.
- **It needs memory.** A snapshot can need as much memory again as the heap. When less is left under the server's limit, the command refuses and prints both figures. `--force` takes it anyway.

:::details Where the memory limit comes from

- On Linux, the lower of the cgroup's `memory.high` and `memory.max` (systemd's `MemoryHigh=` and `MemoryMax=`), less what the cgroup uses.
- Elsewhere, the memory the machine can still hand out.
- A VM or container cap Sovrium cannot see: pass it with `--memory-limit 2G`. The lower of it and the one Sovrium reads applies.
- A refusal started by the signal alone is written to the server's log.

:::

## Treat it as a secret

A snapshot holds whatever the server had in memory: records, sessions, keys. Share it only with people you would give the database to, and delete it once analysed. Sovrium never deletes snapshots for you.

## Related reading

- **Scraping Metrics with Prometheus**: the heap and memory series that show a leak.
- **Lifecycle Commands**: how the CLI finds the running server.

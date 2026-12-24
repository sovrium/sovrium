# sovrium heap-snapshot

> Write a snapshot of the running server's heap into its data directory, without stopping it.

Use when the person asks: "the server keeps using more memory", "find what eats the RAM", "the app gets slower every day and then restarts".

## Operation

No operation ships for this: the person's AI runs, in the project folder of the running server:

```console
$ sovrium heap-snapshot
Heap snapshot written: /var/lib/sovrium/.sovrium/heap-snapshots/2026-12-07T09-14-03.512Z-41822.heapsnapshot
```

`sovrium heap-snapshot [--force] [--memory-limit <size>]`. It finds the server through its lock file, like `sovrium reload`.

- `--force`: take it even when the memory left is smaller than the heap.
- `--memory-limit <size>`: a limit Sovrium cannot read (`512M`, `2G`, or a byte count); the lower of it and the one it reads applies.

## Constraints

- Less memory left under the limit than the heap holds: it writes nothing, prints both figures and exits 1. Rerun with `--force` to accept the risk of the supervisor stopping the server.
- No server running: `Error: No server is running (lock file not found)`, exit 1.
- A `--memory-limit` that is not a size (`lots`) is refused before anything is sent: `Error: --memory-limit takes a size such as 512M, 2G or a byte count.`
- The file holds what the server held in memory: treat it as a secret (**Heap Snapshots**).

## Prove it live

The command prints `Heap snapshot written:` and a path; open that file in a browser's developer tools (Memory tab, Load).

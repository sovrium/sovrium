# sovrium heap-snapshot

> Write a snapshot of the running server's heap into its data directory, without stopping it.

It finds the server through its lock file, like `sovrium reload`.

```bash
sovrium heap-snapshot
# Heap snapshot written: /var/lib/sovrium/.sovrium/heap-snapshots/2026-12-07T09-14-03.512Z-41822.heapsnapshot
```

Open the file in a browser's developer tools (Memory tab, Load). Treat it as a secret: see **Heap Snapshots**.

## Options

| Option                  | Effect                                                                                   |
| ----------------------- | ---------------------------------------------------------------------------------------- |
| `--force`               | Take it even when the memory left is smaller than the heap                               |
| `--memory-limit <size>` | A limit Sovrium cannot read (`512M`, `2G`); the lower of it and the one it reads applies |

```bash
sovrium heap-snapshot --memory-limit 2G
```

:::details When it refuses

- With less memory left under the limit than the heap holds, it writes nothing, prints both figures and exits 1. Rerun with `--force` to accept the risk of the supervisor stopping the server.
- With no server running, it says so and exits 1.
- A `--memory-limit` that is not a size (`lots`) is refused before anything is sent.

:::

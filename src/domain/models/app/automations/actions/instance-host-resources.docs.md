# Host Resources

> Read how full the disks under this app are, and how much memory and CPU it may use, so a supervising app can warn its control plane before a disk fills.

Use when the person asks: "warn me before the server's disk fills up", "send the machine's free space to our control panel every 15 minutes", "how much memory can this app use?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: report-host
    trigger: { type: cron, expression: '*/15 * * * *' }
    actions:
      - { name: host, type: instance, operator: hostResources, props: {} } # takes no props
      - name: send
        type: http
        operator: post
        props:
          url: https://control.example.com/nodes/fleet-01
          body:
            diskUsedPercent: '{{steps.host.disks.data.usedPercent}}'
            diskFreeBytes: '{{steps.host.disks.data.freeBytes}}'
            memoryAvailableBytes: '{{steps.host.memory.availableBytes}}'
```

Every figure is a number, so a whole template sends it as one. A figure that could not be measured is sent as `null`: **Host Resources: Gaps & Privacy**.

## Constraints on the output

The output is `{ measuredAt, disks, memory, cpus, unmeasured }`:

- `measuredAt`: when the figures were read, as an ISO 8601 date-time.
- `disks.data`: the filesystem holding this app's data directory. `disks.instances`: the one holding `SOVRIUM_INSTANCES_DIR`, where the supervised apps live. `disks.engines`: the one holding `SOVRIUM_ENGINES_DIR`, the engine store.
- Each disk is `{ totalBytes, freeBytes, usedBytes, usedPercent }`, as `df` reports it. `freeBytes` is what an ordinary process may still write. `usedPercent` is the used share of used plus free, to one decimal. Two directories on one filesystem report the same figures.
- `memory` is `{ scope, totalBytes, availableBytes, usedBytes, usedPercent }`; `cpus` is `{ scope, count }`: what this instance may use, its own limit when it has one, else the machine's.
- On Linux with cgroup v2, a limit on the process's cgroup (a container's, or a unit's `MemoryMax=` and `CPUQuota=`) is answered when below the machine's figure, with `scope: cgroup`. The smallest limit along the way wins. A CPU quota can make `count` fractional (`1.5`). Otherwise, and on every other platform, the machine's figures are answered, with `scope: machine`.
- `unmeasured`: one `{ figure, reason }` per figure that could not be read (`disks.instances`, `memory`…); empty when all were read.

## Constraints

- It belongs to the instance family and sits behind the same `SOVRIUM_HOST_ACTIONS` switch (**Instance Actions**): the app does not boot with the step while the switch is off, a call from code is refused, and no AI agent is ever granted it.
- It drives no app and needs no systemd, so it also runs on a machine that supervises nothing yet.
- Any prop, a path included, is refused when the config is read: write `props: {}`. The step always measures the same three directories.

## Prove it live

The run history of `report-host` shows `host` with `disks.data.usedPercent` and `memory.scope`; the control plane receives the three numbers.

# Host Resources

> Read how full the disks under this app are, and how much memory and CPU it may use, so a supervising app can warn its control plane before a disk fills.

`hostResources` reads the machine's figures. It takes no props: write `props: {}`.

```yaml
automations:
  - name: report-host
    trigger:
      type: cron
      expression: '*/15 * * * *'
    actions:
      - name: host
        type: instance
        operator: hostResources
        props: {}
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

Every figure is a number, so a whole template sends it as one. A figure that could not be measured is sent as `null`.

:::details The switch, and why it takes no props

- It belongs to the [instance family](/en/docs/automation-instance-actions) and sits behind the same `SOVRIUM_HOST_ACTIONS` switch: the app does not boot with the step while the switch is off, a call from code is refused, and no AI agent is ever granted it.
- It drives no app and needs no systemd, so it also runs on a machine that supervises nothing yet.
- Any prop, a path included, is refused when the config is read. The step always measures the same three directories.

:::

## What it answers

The output is `{ measuredAt, disks, memory, cpus, unmeasured }`:

| Key               | What it holds                                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------------- |
| `measuredAt`      | When the figures were read, as an ISO 8601 date-time                                                                |
| `disks.data`      | The filesystem holding this app's data directory                                                                    |
| `disks.instances` | The filesystem holding `SOVRIUM_INSTANCES_DIR`, where the supervised apps live                                      |
| `disks.engines`   | The filesystem holding `SOVRIUM_ENGINES_DIR`, the engine store                                                      |
| `memory`          | `{ scope, totalBytes, availableBytes, usedBytes, usedPercent }`                                                     |
| `cpus`            | `{ scope, count }`                                                                                                  |
| `unmeasured`      | One `{ figure, reason }` per figure that could not be read (`disks.instances`, `memory`…); empty when all were read |

`memory` and `cpus` are what this instance may use: its own limit when it has one, else the machine's.

:::details How the disk, memory and CPU figures are read

- Each disk is `{ totalBytes, freeBytes, usedBytes, usedPercent }`, as `df` reports it.
- `freeBytes` is what an ordinary process may still write. `usedPercent` is the used share of used plus free, to one decimal.
- Two directories on one filesystem report the same figures.
- On Linux with cgroup v2, a limit on the process's cgroup (a container's, or a unit's `MemoryMax=` and `CPUQuota=`) is answered when below the machine's figure, with `scope: cgroup`. The smallest limit along the way wins.
- A CPU quota can make `count` fractional (`1.5`).
- Otherwise, and on every other platform, the machine's figures are answered, with `scope: machine`.

:::

## A figure that cannot be read

A figure that cannot be read is `null`, never `0`, and is listed in `unmeasured` with its reason. The step still succeeds, so a report can go out with what was read.

:::details Reasons, and a memory limit with unknown usage

- A reason names the variable or the platform, never a path: an unset `SOVRIUM_INSTANCES_DIR`, an engine store not created yet, a platform that does not report memory.
- Under a memory limit whose usage cannot be read, `totalBytes` is still the limit. `availableBytes`, `usedBytes` and `usedPercent` are `null`, and `memory` is listed in `unmeasured`.

:::

## What it leaves out, and who sees it

The output names no path, mount point, device or host name, and only admin-equivalent readers see it.

:::details What is left out, who reads the figures, and when they are measured

- It leaves out the load average and the uptime, which describe the whole machine and so, on a shared one, the other apps.
- Whoever started the run by hand, or an approver, reads that the step completed, without the figures.
- A webhook's default answer never carries them. A later step that sends them somewhere, as the example does, is the author's decision.
- The engine writes none of them to its output.
- The step measures when it runs and at no other time: nothing is sampled in the background, cached or stored outside the step's record. Schedule it with a cron trigger.

:::

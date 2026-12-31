# Host Resources: Gaps & Privacy

> Why a host figure reads `null`, what the host reading leaves out, and who sees the figures it measures.

Use when the person asks: "why is the memory figure empty?", "the disk of the apps shows null", "can a member see the server's figures?", "does Sovrium report our machine's load?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: report-host
    trigger: { type: cron, expression: '*/15 * * * *' } # measured only when it runs
    actions:
      - { name: host, type: instance, operator: hostResources, props: {} }
```

The reading itself, its output and its switch: **Host Resources**.

## Constraints on a missing figure

- A figure that cannot be read is `null`, never `0`, and is listed in `unmeasured` with its reason. The step still succeeds, so a report can go out with what was read.
- A reason names the variable or the platform, never a path: an unset `SOVRIUM_INSTANCES_DIR`, an engine store not created yet, a platform that does not report memory.
- Under a memory limit whose usage cannot be read, `totalBytes` is still the limit. `availableBytes`, `usedBytes` and `usedPercent` are `null`, and `memory` is listed in `unmeasured`.

## Constraints on privacy

- The output names no path, mount point, device or host name, and only admin-equivalent readers see it.
- It leaves out the load average and the uptime, which describe the whole machine and so, on a shared one, the other apps.
- Whoever started the run by hand, or an approver, reads that the step completed, without the figures.
- A webhook's default answer never carries them. A later step that sends them somewhere is the author's decision.
- The engine writes none of them to its output.
- The step measures when it runs and at no other time: nothing is sampled in the background, cached or stored outside the step's record. Schedule it with a cron trigger.

## Prove it live

With `SOVRIUM_INSTANCES_DIR` unset, the run history shows `disks.instances` as `null` and lists it in `unmeasured` with its reason; a member's view of the run shows the step completed, without figures.

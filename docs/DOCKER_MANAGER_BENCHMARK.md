# Docker Manager benchmark

Measured on the same isolated Docker Engine 29.10.1 daemon in Docker Desktop for the Linux Agent integration run. Times are wall-clock observations for individual tasks, including the Engine API request. Container, daemon and registry time are included. The fixture had only a few Docker objects.

| Task | Wall clock |
| --- | ---: |
| List, filtered and paginated | 7 ms |
| Container inspect | 2 ms |
| Container logs, small sample | 3 ms |
| CPU and RAM snapshot | 1.014 s |
| Create a container | 405 ms |
| Start a container | 182 ms |
| Pull Alpine image | 3.572 s |
| Restart the fixture container | 10.462 s |
| Compose discovery | 10 ms |
| Compose stop and remove two containers | 20.456 s |
| Docker disk usage | 35 ms |

| Binary | v0.6.0 | v0.7.0 | Growth |
| --- | ---: | ---: | ---: |
| Linux amd64 | 7,549,112 bytes | 7,708,856 bytes | 2.12% |
| Linux arm64 | 7,078,072 bytes | 7,209,144 bytes | 1.85% |

The browser fixture recorded zero Docker tasks before the user requested data, and switching back to a cached tab did not enqueue another task. No Docker timers run in the Agent when there is no Docker task.

Idle measurements used two isolated QEMU VMs running actual systemd. One 12-second window was sampled on each version and permission profile using the same HTTPS polling fixture. CPU is systemd cgroup usage, RAM is process RSS, and traffic is per direction on loopback. Loopback includes the measurement requests.

| Ubuntu and mode | Agent | CPU use | RSS | Loopback RX / TX | Agent polls |
| --- | --- | ---: | ---: | ---: | ---: |
| 24.04 Administrator | v0.6.0 | 26.69 ms | 10,744 KiB | 4,871 / 4,871 bytes | 2 |
| 24.04 Administrator | v0.7.0 | 34.87 ms | 11,852 KiB | 4,767 / 4,767 bytes | 2 |
| 26.04 Standard | v0.6.0 | 28.11 ms | 10,980 KiB | 7,043 / 7,043 bytes | 2 |
| 26.04 Standard | v0.7.0 | 44.09 ms | 12,828 KiB | 7,060 / 7,060 bytes | 2 |

One short QEMU sample per profile cannot establish a general overhead threshold. The sample tests did not measure broker traffic, Redis commands in a cloud idle window, daemon resource use, or Agent peak RSS while reading large logs, pulling images or operating Compose projects.

The signed installer upgrade preserved the identity and MQTT cache fixture byte for byte on both VMs. The Ubuntu 24.04 Administrator fixture then started, restarted and stopped the Docker systemd service, read its journal, created a volume and started a sample container. On Ubuntu 26.04, Standard was denied daemon control both before and after a local systemd drop-in granted Docker socket access. Inspection reported permission denied before the access grant and running after it.

## Compose and bind mount follow-up

The rebuilt v0.7.0 candidate measures 8,065,208 bytes for amd64 and 7,536,824 bytes for arm64. The prior signed v0.7.0 candidates were 7,708,856 and 7,209,144 bytes respectively. Both builds used the same release version.

The four-service fixture on Docker Engine 29.10.1 measured a cold Compose pull of about 14.7 s, initial build of 8.0 s and initial deploy of 1.1 s. A service redeploy in a later warm run took about 11.8 s, including the container's stop grace period. These timings include daemon and registry work and exclude Agent idle usage.

The two isolated Ubuntu VMs repeated the signed upgrade from v0.6.0 with the new candidate. Each idle window lasted 12 seconds. Only Agent cgroup CPU and process RSS are shown. Loopback traffic includes fixture sampling requests.

| System and mode | Version | CPU | RSS | RX / TX | Polls |
| --- | --- | ---: | ---: | ---: | ---: |
| 24.04 Administrator | v0.6.0 | 75.09 ms | 10,728 KiB | 5,188 / 5,188 bytes | 2 |
| 24.04 Administrator | v0.7.0 | 28.09 ms | 13,260 KiB | 4,767 / 4,767 bytes | 2 |
| 26.04 Standard | v0.6.0 | 26.64 ms | 11,000 KiB | 6,917 / 6,917 bytes | 2 |
| 26.04 Standard | v0.7.0 | 29.01 ms | 13,260 KiB | 7,034 / 7,034 bytes | 2 |

Cloud MQTT and Redis idle counters and peak build memory were outside this sample.

The four-service Compose scenario also passed through the real R2 multipart API, File Manager edit task, HTTPS Agent, Redis progress and local PostgreSQL task history. This integration run took about 169 seconds, including uploads, task polling and the second deployment. A separate Engine fixture inserted a PostgreSQL row before dismantling the project and queried the retained row after deploying again.

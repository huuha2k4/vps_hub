# Docker Manager Phase 4.1

The React route `/docker/:serverId?` uses the VPS inventory selector. Opening a route or switching VPS creates no Docker task. A user request submits a structured operation over HTTPS. NestJS checks ownership, the active agent, version, connectivity, and the queue before creating a task. The Docker queue admits one operation at a time, including against an occupied File Manager queue.

MQTT continues to send wake signals. The existing HTTPS claim and result endpoints carry task input, leases and results. If MQTT is unavailable the existing Redis or PostgreSQL polling transport still applies. Docker input and results require ephemeral Redis storage regardless of the wake transport. PostgreSQL stores action, task status and audit references. This phase uses the existing schema.

Agent negotiates with Docker Engine through `/run/docker.sock` using API 1.41–1.49. It uses fixed `systemctl` and `journalctl` commands for `docker.service` only, plus `docker compose version --short` to detect the plugin. Application metrics, disk usage and logs are collected on demand. Opt-in log follow uses bounded snapshots and a timestamp cursor.

Docker tasks use the existing lease, one attempt per operation, and optional cancellation checked during execution. Cancellation of a write can leave changes applied. The UI reports an unknown outcome when appropriate, and the operator checks Docker before submitting a new mutation.

For pull and build work, the Agent attaches changed progress snapshots to the existing five-second control request while the task runs. A final snapshot can accompany task completion. Redis keys are scoped by owner, VPS and task, and the Backend returns the latest snapshot in the normal status response. The idle polling schedule is unchanged.

[Docker Engine API](https://docs.docker.com/reference/api/engine/version/v1.45/)

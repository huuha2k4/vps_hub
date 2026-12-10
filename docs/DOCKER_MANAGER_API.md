# Docker Manager API

Use an authenticated VPSHub user session and the owning server ID.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/servers/:id/docker/tasks` | Enqueue an operation with a UUID v4 `requestId` and an `input` object. Returns HTTP 202. |
| GET | `/api/servers/:id/docker/tasks/:taskId` | Read status and temporary result. Returns HTTP 410 if the result expired. |
| DELETE | `/api/servers/:id/docker/tasks/:taskId` | Cancel a pending task or request cancellation of a running task. |

```json
{
  "requestId": "a61afcd2-25e0-4a27-8b97-b22320b49100",
  "input": { "operation": "list", "kind": "containers", "page": 1, "limit": 20, "state": "running", "sort": "asc" }
}
```

Reads use `DOCKER_READ`, mutations use `DOCKER_WRITE`. Agent v0.7.0 or newer is required. The agent endpoint `/api/agent/file-tasks/:id/result` accepts the temporary result only with the matching active lease. `GET /api/servers/:id/agent` exposes `dockerManagerAvailable`.

| Kind | Operations |
| --- | --- |
| With no kind | `overview`, `disk`, `prune-build-cache`, `daemon-start`, `daemon-stop`, `daemon-restart`, `daemon-logs` |
| `containers` | `list`, `inspect`, `logs`, `stats`, `create`, `start`, `stop`, `restart`, `pause`, `unpause`, `rename`, `update`, `kill`, `remove` |
| `images` | `list`, `inspect`, `pull`, `tag`, `remove` |
| `volumes` | `list`, `inspect`, `create`, `remove` |
| `networks` | `list`, `inspect`, `create`, `connect`, `disconnect`, `remove` |
| `compose` | `list`, `start`, `stop`, `restart`, `down` |
| Containers, images, volumes and networks | `cleanup-preview` and `cleanup` |

Use `confirm: true` for destructive or disruptive operations. Cleanup applies explicit IDs from the preview and rechecks on execution. Container batches support up to 20 IDs. Logs take `tail` of 100, 500 or 1000, plus an optional RFC3339 cursor via `since`. Agent returns timestamps, `cursor` and a truncation flag. The browser handles filtered copying and download locally.

Container creation takes `name`, `image`, optional bridge `network`, and a `config` object. Supported fields are `command`, `entrypoint`, `env`, `ports`, `volumes`, `restartPolicy`, `memoryBytes`, `nanoCpus`, `workingDir`, `user`, and `labels`. Ports take `host`, `container`, and optional `protocol`. Volume mounts take `volume`, `target`, and optional `readOnly`. `update` accepts restart policy, memory and CPU fields.

If the backend returns `DOCKER_OUTCOME_UNKNOWN`, inspect the target before submitting a new task.

Source Compose operations take `kind: "compose"` and `config: { root, files, env?, service? }`. Paths are workspace-relative. Mutations require confirmation. Operations include `compose-validate`, `compose-status`, `compose-pull`, `compose-build`, `compose-up`, `compose-recreate`, `compose-redeploy`, `compose-start`, `compose-stop`, `compose-restart` and `compose-down`.

Standalone `build-image` takes `kind: "images"`, an image tag and `config: { root, context, dockerfile? }`. The Dockerfile path is relative to the context. Container creation accepts `config.binds` with `root`, `path`, `target` and `readOnly`.

Docker task reads can include `progress`, at most 32 entries with `step`, `status` and `elapsedMs`. Agent attaches a changed snapshot to the existing leased control call. Redis retains the latest snapshot for 180 seconds. There are no generated percentages.

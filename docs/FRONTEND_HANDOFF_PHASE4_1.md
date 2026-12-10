# Frontend handoff Phase 4.1

Docker Manager appears below Quản lý tệp and supports `/docker` and `/docker/:serverId`. It uses the File Manager VPS selector and the existing internal React Router links. The work area resets when the VPS changes. Docker tasks start after a user action, and previously loaded lists remain in memory per tab and filter until a related write invalidates them.

The page includes Docker overview, containers, images, volumes, networks, Compose and disk usage. Container and resource details open below the table. Long-running requests display status and a cancel action. Results appear as a toast in the lower corner. The log panel supports searching loaded lines, copying, downloading and explicitly starting or stopping follow. Switching tabs, switching servers, hiding the browser tab, leaving the page or a failed follow request stops new follow tasks.

See [Docker Manager API](DOCKER_MANAGER_API.md) and the Docker topics under `/help`.

The File Manager menu links a Compose file to Docker Manager. Docker Manager links back to the existing editor for Compose and .env. The project form supports confirmation, service selection and progress. The standalone create form can pick a bind source through File Manager.

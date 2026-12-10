# Docker Compose Manager

The Agent discovers existing projects via Compose labels on containers. The Compose tab shows project name, working directory, config files, service names and container state. It supports starting, stopping and restarting services or project containers. Open a service to see its logs.

**Dừng và gỡ container** stops and removes the selected project's containers while keeping attached volumes and project networks. This operation uses the Engine API and preserves those resources intentionally.

Select a Compose file in File Manager. Its parent is the project directory. Choose up to three YAML overrides and one explicit .env file from the same directory. Open the directory and edit source files using the existing File Manager. The Agent derives a stable project name from the workspace and first file. Projects deployed under other names remain available in the discovery list.

The source workflow supports validate, status, pull, build, deploy, recreate, redeploy, start, stop, restart and down. Use Build before the first Deploy for local Dockerfiles. Redeploy builds then recreates the selected service or project. Down for a single service stops and removes that service container. The full source workflow runs Compose down with no volume or image removal options.

Build contexts are limited to the project tree and copied into a per-build snapshot. The snapshot skips dotenv and known credential paths. Compose includes, extends, service env_file, build arguments, alternate build contexts, privileged mode, devices, host namespaces, raw Compose bind mappings and external volume/network definitions are outside this profile. The standalone container form has a separate File Manager bind picker.

The browser receives bounded, timestamped Docker step states. Agent excludes arbitrary CLI output, Dockerfile commands and resolved configuration. An interrupted deployment can leave resources changed. Check project status before starting another mutation.

[Docker Compose config reference](https://docs.docker.com/reference/cli/docker/compose/config/)

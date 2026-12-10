export type AgentMode = 'admin' | 'standard';

export function agentCommands(installerUrl?: string) {
  const url = installerUrl && /^https?:\/\/[a-zA-Z0-9.:_%/~+-]+$/.test(installerUrl)
    ? installerUrl : 'https://vps.huuha.tech/install.sh';
  const installer = `work=$(mktemp -d) && curl -fsSL '${url}' -o "$work/install.sh" && sudo sh "$work/install.sh"`;
  return {
    install: installer,
    update: `${installer} --update`,
    mode: (mode: AgentMode) => `${installer} --mode ${mode}`,
    uninstall: `${installer} --uninstall`,
    start: 'sudo systemctl start vpshub-agent.service',
    stop: 'sudo systemctl stop vpshub-agent.service',
    restart: 'sudo systemctl restart vpshub-agent.service',
    status: 'sudo systemctl status vpshub-agent.service --no-pager',
    logs: 'sudo journalctl -u vpshub-agent.service -n 80 --no-pager',
    version: '/usr/local/bin/vpshub-agent --version 2>/dev/null || /usr/local/bin/vpshub-agent version',
    resources: 'sudo systemctl show vpshub-agent.service -p MainPID -p MemoryCurrent -p CPUUsageNSec\npid=$(systemctl show -p MainPID --value vpshub-agent.service)\n[ "$pid" -gt 0 ] && ps -p "$pid" -o pid,user,%cpu,rss,etime,comm',
    filesystem: 'sudo systemctl show vpshub-agent.service -p User -p ProtectSystem -p ProtectHome -p ReadWritePaths',
  };
}

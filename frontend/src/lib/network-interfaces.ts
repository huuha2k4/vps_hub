import type { SystemInfoResult } from '../types/api';

export type NetworkInterfaceItem = SystemInfoResult['interfaces'][number];

export type ClassifiedInterface = {
  iface: NetworkInterfaceItem;
  role: 'primary' | 'public' | 'vpn' | 'internal';
  roleLabel: string;
  ipv4: string[];
  ipv6: string[];
};

const DOCKER_OR_VIRTUAL_PATTERN =
  /^(lo|docker\d*|br-[a-f0-9]+|veth[a-z0-9_-]*|virbr\d*|cni\d*|flannel\.\d+|kube-[a-z0-9_-]*|podman\d*|lxcbr\d*|lxdbr\d*|vboxnet\d*|vmnet\d*)$/i;

const VPN_PATTERN = /^(tun\d*|tap\d*|wg\d*|tailscale\d*|ts\d*|zt[a-z0-9]+|utun\d*|ppp\d*|ipsec\d*)$/i;

export function isIpv6(address: string): boolean {
  return address.includes(':');
}

function stripZone(address: string): string {
  const idx = address.indexOf('%');
  return idx === -1 ? address : address.slice(0, idx);
}

function firstIpv6Hextet(address: string): number | null {
  const clean = stripZone(address).toLowerCase();
  if (!clean.includes(':')) return null;
  if (clean.startsWith('::')) return 0;
  const first = clean.split(':', 1)[0];
  if (!first || !/^[0-9a-f]{1,4}$/.test(first)) return null;
  return Number.parseInt(first, 16);
}

function parseIpv4Octets(address: string): number[] | null {
  const parts = stripZone(address).split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return nums;
}

export function isLoopbackIp(address: string): boolean {
  const clean = stripZone(address).toLowerCase();
  return clean === '::1' || clean === '127.0.0.1' || clean.startsWith('127.');
}

export function isLinkLocalIp(address: string): boolean {
  const clean = stripZone(address).toLowerCase();
  if (clean.startsWith('169.254.')) return true;
  const first = firstIpv6Hextet(clean);
  // fe80::/10 -> 0xfe80..0xfebf
  return first !== null && (first & 0xffc0) === 0xfe80;
}

export function isUlaIpv6(address: string): boolean {
  const first = firstIpv6Hextet(address);
  // fc00::/7 -> 0xfc00..0xfdff
  return first !== null && (first & 0xfe00) === 0xfc00;
}

export function isCgnatIpv4(address: string): boolean {
  const octets = parseIpv4Octets(address);
  if (!octets) return false;
  // 100.64.0.0/10
  return octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127;
}

export function isPrivateIp(address: string): boolean {
  if (isLoopbackIp(address) || isLinkLocalIp(address)) return true;
  if (isIpv6(address)) {
    const clean = stripZone(address).toLowerCase();
    if (isUlaIpv6(clean)) return true;
    return clean === '::' || clean.startsWith('::ffff:127.') || clean.startsWith('::ffff:10.') ||
      clean.startsWith('::ffff:192.168.');
  }
  const octets = parseIpv4Octets(address);
  if (!octets) return true;
  const [a] = octets;
  if (a === 0 || a === 10 || a === 127) return true;
  if (isCgnatIpv4(address)) return true;
  if (a === 169 && octets[1] === 254) return true;
  if (a === 172 && octets[1] >= 16 && octets[1] <= 31) return true;
  if (a === 192 && octets[1] === 168) return true;
  if (a >= 224) return true;
  return false;
}

export function isPublicIp(address: string): boolean {
  if (isPrivateIp(address)) return false;
  if (isIpv6(address)) {
    const clean = stripZone(address).toLowerCase();
    const first = firstIpv6Hextet(clean);
    if (first === null || first < 0x2000 || first > 0x3fff) return false;
    // Exclude documentation / transition prefixes (2001:db8::/32, 2001::/23, 2002::/16, 3fff::/20)
    if (clean.startsWith('2001:db8:') || clean.startsWith('2002:') || clean.startsWith('3fff:')) return false;
    return true;
  }
  return true;
}

export function isRoutableIp(address: string): boolean {
  return !isLoopbackIp(address) && !isLinkLocalIp(address);
}

export function classifyNetworkInterfaces(
  interfaces: NetworkInterfaceItem[] = [],
  info?: SystemInfoResult,
  extraAddresses: [string, string][] = [],
): { visible: ClassifiedInterface[]; internal: ClassifiedInterface[] } {
  const publicTargets = new Set<string>(
    [info?.publicIpv4, info?.publicIpv6, info?.ipAddress].filter((v): v is string => Boolean(v)),
  );
  const privateTargets = new Set<string>(
    [info?.privateIpv4, info?.privateIpv6].filter((v): v is string => Boolean(v)),
  );
  for (const [, addr] of extraAddresses) {
    if (isPublicIp(addr)) publicTargets.add(addr);
    else if (isRoutableIp(addr)) privateTargets.add(addr);
  }

  // Determine primary interface index based on observed public/private route IPs (never hardcoding eth0)
  let primaryIndex = interfaces.findIndex(
    (iface) =>
      !DOCKER_OR_VIRTUAL_PATTERN.test(iface.name) &&
      !VPN_PATTERN.test(iface.name) &&
      iface.addresses.some((addr) => publicTargets.has(addr)),
  );

  if (primaryIndex === -1) {
    primaryIndex = interfaces.findIndex(
      (iface) =>
        !DOCKER_OR_VIRTUAL_PATTERN.test(iface.name) &&
        !VPN_PATTERN.test(iface.name) &&
        iface.addresses.some((addr) => privateTargets.has(addr)),
    );
  }

  if (primaryIndex === -1) {
    primaryIndex = interfaces.findIndex(
      (iface) =>
        !DOCKER_OR_VIRTUAL_PATTERN.test(iface.name) &&
        !VPN_PATTERN.test(iface.name) &&
        iface.addresses.some((addr) => isRoutableIp(addr)),
    );
  }

  const visible: ClassifiedInterface[] = [];
  const internal: ClassifiedInterface[] = [];

  interfaces.forEach((iface, index) => {
    const ipv4 = iface.addresses.filter((addr) => !isIpv6(addr));
    const ipv6 = iface.addresses.filter((addr) => isIpv6(addr));
    const hasRoutable = iface.addresses.some((addr) => isRoutableIp(addr));
    const hasPublic = iface.addresses.some((addr) => isPublicIp(addr));
    const isVirtual = DOCKER_OR_VIRTUAL_PATTERN.test(iface.name);
    const isVpn = VPN_PATTERN.test(iface.name);

    if (index === primaryIndex) {
      visible.push({ iface, role: 'primary', roleLabel: 'Mạng chính', ipv4, ipv6 });
      return;
    }

    if (!isVirtual && hasPublic) {
      visible.push({ iface, role: 'public', roleLabel: 'Public', ipv4, ipv6 });
      return;
    }

    if (isVpn && hasRoutable) {
      visible.push({ iface, role: 'vpn', roleLabel: 'VPN', ipv4, ipv6 });
      return;
    }

    const internalLabel = /^lo$/i.test(iface.name)
      ? 'Loopback'
      : /^(docker|br-|veth)/i.test(iface.name)
        ? 'Docker / Bridge'
        : isVpn
          ? 'VPN chưa có IP'
          : 'Mạng nội bộ';

    internal.push({ iface, role: 'internal', roleLabel: internalLabel, ipv4, ipv6 });
  });

  return { visible, internal };
}

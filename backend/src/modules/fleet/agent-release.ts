import { Inject, Injectable } from '@nestjs/common';
import { createHash, verify } from 'node:crypto';
import { ENV, type Env } from '../../config/env';
import { compareVersions } from '../../common/utils/agent-version';

const minimumVersion = '0.2.1';
const projectKey = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEASRXlrRtfvpS8eJPWBfwP+LX9KWyCLCJBW79BuchW0jY=
-----END PUBLIC KEY-----`;
const binaries = ['vpshub-agent-linux-amd64', 'vpshub-agent-linux-arm64'];
type Release = { latestVersion: string | null; releaseNotesUrl: string | null };
type Asset = { name: string; state: string; size: number; digest: string; browser_download_url: string };
const unavailable: Release = { latestVersion: null, releaseNotesUrl: null };

async function download(url: string, max: number) {
  const response = await fetch(url, { signal: AbortSignal.timeout(2500) });
  if (!response.ok || !response.body) throw new Error('Release file unavailable');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.length;
      if (size > max) throw new Error('Release file exceeds limit');
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
}

@Injectable()
export class AgentRelease {
  private cached?: { until: number; value: Promise<Release> };

  constructor(@Inject(ENV) private readonly env: Env) {}

  get installerUrl() { return this.env.agentInstallScript; }

  command(option = '') {
    return `curl -fsSL ${this.env.agentInstallScript} -o /tmp/vpshub-install.sh && sudo sh /tmp/vpshub-install.sh${option ? ` ${option}` : ''}`;
  }

  metadata() {
    if (!this.env.agentReleaseVersion) return Promise.resolve(unavailable);
    if (!this.cached || this.cached.until < Date.now()) {
      const current = { until: Date.now() + 900_000, value: this.check() };
      this.cached = current;
      void current.value.then(release => { if (!release.latestVersion) current.until = Date.now() + 60_000; });
    }
    return this.cached.value;
  }

  status(version: string, release: Release) {
    const comparison = compareVersions(version, minimumVersion);
    const update = release.latestVersion && compareVersions(version, release.latestVersion);
    return { ...release, minimumVersion, updateAvailable: typeof update === 'number' && update < 0,
      compatible: comparison === null ? null : comparison >= 0,
      installerUrl: this.env.agentInstallScript, updateCommand: this.command('--update'), uninstallCommand: this.command('--uninstall') };
  }

  async publicMetadata() {
    return { ...await this.metadata(), minimumVersion, protocolVersion: 1, automaticUpdates: false,
      installerUrl: this.installerUrl };
  }

  private async check(): Promise<Release> {
    const { agentReleaseRepository: repo, agentReleaseVersion: version } = this.env;
    const tag = `v${version}`;
    const base = `https://github.com/${repo}/releases`;
    try {
      const response = await fetch(`https://api.github.com/repos/${repo}/releases/tags/${tag}`, {
        headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(2500),
      });
      if (!response.ok) return unavailable;
      const release = await response.json() as { draft: boolean; prerelease: boolean; tag_name: string; assets: Asset[] };
      if (release.draft !== false || release.prerelease !== false || release.tag_name !== tag) return unavailable;
      const asset = (name: string, size: number) => {
        const matches = release.assets.filter(item => item.name === name);
        const url = `${base}/download/${tag}/${name}`;
        if (matches.length !== 1 || matches[0].state !== 'uploaded' || matches[0].browser_download_url !== url ||
          !Number.isSafeInteger(matches[0].size) || matches[0].size <= 0 || matches[0].size > size ||
          !/^sha256:[a-f0-9]{64}$/.test(matches[0].digest)) throw new Error('Release asset invalid');
        return matches[0];
      };
      const small = [asset('SHA256SUMS', 16384), asset('SHA256SUMS.sig', 64)];
      const [manifest, signature] = await Promise.all(small.map(async item => {
        const file = await download(item.browser_download_url, item.size);
        if (file.length !== item.size || `sha256:${createHash('sha256').update(file).digest('hex')}` !== item.digest) {
          throw new Error('Release asset changed');
        }
        return file;
      }));
      if (signature.length !== 64 || !verify(null, manifest, this.env.agentReleasePublicKey ?? projectKey, signature)) return unavailable;
      const lines = manifest.toString('ascii').trimEnd().split('\n');
      for (const name of binaries) {
        const digest = asset(name, 33554432).digest.slice(7);
        if (lines.filter(line => line === `${digest}  ${name}`).length !== 1 || lines.filter(line => line.endsWith(` ${name}`)).length !== 1) return unavailable;
      }
      return { latestVersion: version ?? null, releaseNotesUrl: `${base}/tag/${tag}` };
    } catch { return unavailable; }
  }
}

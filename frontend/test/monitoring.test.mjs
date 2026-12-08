import assert from 'node:assert/strict';
import test from 'node:test';
import { QueryClient } from '@tanstack/react-query';
import { clearAccountQueries } from '../src/app/query-client.ts';
import { agentVersionLabel, allowCollection, snapshotIsOld, transportLabels } from '../src/lib/monitoring.ts';

test('only confirmed broker evidence is labelled as a connected MQTT session', () => {
  const mqtt = { connectionStatus: 'ONLINE', configuredTransport: 'MQTT', connectionSource: 'MQTT', observedTransport: 'MQTT' };
  assert.equal(transportLabels(mqtt).observed, 'MQTT đang kết nối');
  assert.equal(transportLabels({ ...mqtt, connectionStatus: 'OFFLINE' }).observed, 'Chưa xác nhận');
  assert.equal(transportLabels({ ...mqtt, connectionSource: 'NONE' }).observed, 'Chưa xác nhận');
  assert.equal(transportLabels({ ...mqtt, connectionSource: 'REDIS', observedTransport: 'REDIS' }).observed, 'Redis qua HTTPS');
  assert.equal(transportLabels({ ...mqtt, connectionSource: 'POSTGRES', observedTransport: 'POSTGRES' }).observed, 'PostgreSQL qua HTTPS');
});

test('only an eligible ONLINE or UNKNOWN server can enqueue a manual collection', () => {
  for (const status of ['PENDING', 'OFFLINE', 'DISABLED']) assert.equal(allowCollection({ connectionStatus: status, canRefresh: true }), false);
  assert.equal(allowCollection({ connectionStatus: 'UNKNOWN', canRefresh: true }), true);
  assert.equal(allowCollection({ connectionStatus: 'ONLINE', canRefresh: false }), false);
});

test('snapshots become stale at their threshold and version labels use backend evidence', () => {
  const snapshot = { stale: false, collectedAt: '2026-12-08T00:00:00Z', staleAfterSeconds: 300 };
  assert.equal(snapshotIsOld(snapshot, Date.parse('2026-12-08T00:04:59Z')), false);
  assert.equal(snapshotIsOld(snapshot, Date.parse('2026-12-08T00:05:00Z')), true);
  assert.equal(agentVersionLabel({ version: '0.2.1', compatible: true, updateAvailable: false, latestVersion: '0.2.1' }), 'Đang dùng bản mới nhất');
  assert.equal(agentVersionLabel({ version: '0.2.0', compatible: false, updateAvailable: true, latestVersion: '0.2.1' }), 'Không tương thích');
});

test('switching accounts clears the previous account monitoring and session-list caches', () => {
  const client = new QueryClient();
  const session = ['auth', 'session'];
  client.setQueryData(session, { id: 'owner' });
  const keys = [['servers', 'inventory'], ['agents', 'inventory'], ['audit-logs'], ['server-snapshots', 'a'], ['auth', 'sessions']];
  keys.forEach((key) => client.setQueryData(key, { owner: 'owner' }));
  clearAccountQueries(client);
  assert.equal(client.getQueryData(session).id, 'owner');
  keys.forEach((key) => assert.equal(client.getQueryData(key), undefined));
});

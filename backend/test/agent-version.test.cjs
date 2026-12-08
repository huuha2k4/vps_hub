const { test } = require('node:test');
const assert = require('node:assert/strict');
const { compareVersions } = require('../dist/src/common/utils/agent-version.js');

test('Agent versions apply SemVer component, prerelease and build precedence', () => {
  assert.ok(compareVersions('0.10.0', '0.2.1') > 0);
  assert.ok(compareVersions('0.3.0-rc.2', '0.3.0-rc.11') < 0);
  assert.ok(compareVersions('0.3.0-rc.1', '0.3.0') < 0);
  assert.ok(compareVersions('0.3.0-1', '0.3.0-alpha') < 0);
  assert.equal(compareVersions('0.3.0+build.2', '0.3.0+build.1'), 0);
  assert.equal(compareVersions('0.3.0-01', '0.3.0'), null);
});

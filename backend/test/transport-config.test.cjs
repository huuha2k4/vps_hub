const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readEnv } = require('../dist/src/config/env.js');

test('EMQX Cloud Serverless uses an existing polling transport and self-hosted MQTT stays opt-in', () => {
  const vars = {
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://test@127.0.0.1/test',
    JWT_ACCESS_SECRET: 'test-secret-that-has-many-distinct-characters-123',
    FRONTEND_URL: 'http://localhost:5175',
    CORS_ORIGINS: '',
    COOKIE_SAME_SITE: 'lax',
    AGENT_TRANSPORT: 'mqtt',
    MQTT_TOPIC_PREFIX: 'vpshub/v1/test',
    MQTT_BROKER_URL: 'ssl://fixture.emqxsl.com:8883',
    MQTT_API_BASE_URL: 'https://fixture.emqxsl.com:8443/api/v5',
    MQTT_API_KEY: 'fixture',
    MQTT_API_SECRET: 'fixture-only',
    MQTT_SERVERLESS_SINGLE_OWNER: 'false',
    REDIS_REST_URL: 'https://fixture.upstash.io',
    REDIS_REST_TOKEN: 'fixture-only',
    ALLOW_REGISTRATION: 'true',
  };
  const before = Object.fromEntries(Object.keys(vars).map(key => [key, process.env[key]]));
  try {
    Object.assign(process.env, vars);
    assert.equal(readEnv().agentTransport, 'redis');
    assert.equal(readEnv().mqttServerlessFallback, true);
    process.env.MQTT_SERVERLESS_SINGLE_OWNER = 'true';
    assert.equal(readEnv().agentTransport, 'mqtt');
    assert.equal(readEnv().mqttServerlessSingleOwner, true);
    process.env.NODE_ENV = 'production';
    process.env.FRONTEND_URL = 'https://fixture.example.test';
    assert.equal(readEnv().registration, false);
    process.env.NODE_ENV = 'test';
    process.env.FRONTEND_URL = vars.FRONTEND_URL;
    process.env.MQTT_SERVERLESS_SINGLE_OWNER = 'false';
    delete process.env.REDIS_REST_URL;
    delete process.env.REDIS_REST_TOKEN;
    assert.equal(readEnv().agentTransport, 'postgres');
    process.env.MQTT_BROKER_URL = 'tls://broker.example.test:8883';
    process.env.MQTT_API_BASE_URL = 'https://broker.example.test/api/v5';
    assert.equal(readEnv().agentTransport, 'mqtt');
    assert.equal(readEnv().mqttServerlessFallback, false);
  } finally {
    for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

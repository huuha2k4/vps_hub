import { createApplication } from './bootstrap/application';

async function main() {
  const { app, env } = await createApplication('standalone');
  app.enableShutdownHooks();
  await app.listen(env.port, env.host);
  console.info(`VPSHub API listening at ${env.host}:${env.port}`);
}

void main().catch(() => {
  console.error('VPSHub API could not start. Check environment and listener configuration.');
  process.exitCode = 1;
});

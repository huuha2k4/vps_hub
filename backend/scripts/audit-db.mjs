import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import pg from 'pg';

const require = createRequire(import.meta.url);
const expected = [
  'users', 'refresh_tokens', 'servers', 'agents', 'agent_registration_tokens',
  'server_metrics', 'agent_tasks', 'audit_logs',
];

const catalog = {
  tables: `SELECT c.relname AS name, c.relkind AS kind, c.relrowsecurity AS row_security,
    pg_get_partkeydef(c.oid) AS partition_key,
    pg_get_expr(c.relpartbound,c.oid) AS partition_bound,
    has_table_privilege(current_user, c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER') AS writable
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname=$1 AND c.relkind IN ('r','p') ORDER BY c.relname`,
  columns: `SELECT c.relname AS table_name, a.attnum AS position, a.attname AS name,
    format_type(a.atttypid,a.atttypmod) AS type, a.attnotnull AS not_null,
    pg_get_expr(d.adbin,d.adrelid) AS default, a.attidentity AS identity, a.attgenerated AS generated
    FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
    WHERE n.nspname=$1 AND c.relkind IN ('r','p') AND a.attnum>0 AND NOT a.attisdropped
    ORDER BY c.relname,a.attnum`,
  constraints: `SELECT c.relname AS table_name, x.conname AS name, x.contype AS type,
    x.convalidated AS validated, pg_get_constraintdef(x.oid,true) AS definition
    FROM pg_constraint x JOIN pg_class c ON c.oid=x.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname=$1 ORDER BY c.relname,x.conname`,
  indexes: `SELECT c.relname AS table_name, i.relname AS name, x.indisvalid AS valid,
    x.indisprimary AS primary, x.indisunique AS unique,
    pg_get_expr(x.indpred,x.indrelid) AS predicate, pg_get_expr(x.indexprs,x.indrelid) AS expressions,
    pg_get_indexdef(i.oid) AS definition
    FROM pg_index x JOIN pg_class c ON c.oid=x.indrelid JOIN pg_class i ON i.oid=x.indexrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 ORDER BY c.relname,i.relname`,
  triggers: `SELECT c.relname AS table_name, t.tgname AS name, t.tgenabled AS enabled,
    pg_get_triggerdef(t.oid,true) AS definition, pg_get_functiondef(t.tgfoid) AS function_definition
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname=$1 AND NOT t.tgisinternal ORDER BY c.relname,t.tgname`,
  functions: `SELECT p.oid::regprocedure::text AS signature, pg_get_functiondef(p.oid) AS definition
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname=$1 AND p.prokind IN ('f','p','w') ORDER BY signature`,
  extensions: `SELECT extname AS name, extversion AS version, n.nspname AS schema
    FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace
    WHERE n.nspname=$1 OR n.nspname='pg_catalog' ORDER BY name`,
};

function checkEndpoint() {
  const raw = process.env.NEON_AUDIT_URL?.trim() || process.env.DIRECT_URL?.trim();
  if (!raw) throw new Error('Set NEON_AUDIT_URL or DIRECT_URL.');
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('The Neon audit connection URL is invalid.');
  }
  if (!['postgresql:', 'postgres:'].includes(url.protocol) || url.hostname.includes('-pooler') ||
    !url.hostname.endsWith('.neon.tech') || !['require', 'verify-full'].includes(url.searchParams.get('sslmode'))) {
    throw new Error('Use a direct Neon endpoint with sslmode=require or verify-full.');
  }
  const schema = url.searchParams.get('schema') ?? 'public';
  if (!/^[a-z_][a-z_0-9]*$/.test(schema)) throw new Error('Unsupported audit schema name.');
  return { url, schema };
}

export async function inspect(url, schema) {
  const client = new pg.Client({
    connectionString: url.toString(), connectionTimeoutMillis: 12000,
    enableChannelBinding: url.searchParams.get('channel_binding') === 'require',
    options: '-c default_transaction_read_only=on -c statement_timeout=15000',
  });
  try {
    await client.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows: [check] } = await client.query(`SELECT version() AS version,
      current_setting('server_version_num')::int AS version_number,
      current_setting('transaction_read_only') AS transaction_read_only,
      current_setting('server_encoding') AS encoding,
      current_setting('TimeZone') AS timezone`);
    const report = { ...check, schema };
    if (check.transaction_read_only !== 'on') throw new Error('Catalog audit requires a read-only transaction.');
    for (const [name, query] of Object.entries(catalog)) report[name] = (await client.query(query, [schema])).rows;
    report.missingTables = expected.filter((name) => !report.tables.some((table) => table.name === name));
    report.additionalTables = report.tables.map(({ name }) => name).filter((name) => !expected.includes(name));
    await client.query('ROLLBACK');
    return report;
  } finally {
    await client.end().catch(() => {});
  }
}

async function main() {
  const { url, schema } = checkEndpoint();
  let report;
  try {
    report = await inspect(url, schema);
  } catch (error) {
    const code = typeof error?.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(error.code) ? ` (${error.code})` : '';
    throw new Error(`Neon read-only connection/catalog inspection failed${code}.`);
  }
  await mkdir('.db-audit', { recursive: true });
  const output = await mkdtemp(join('.db-audit', 'audit-'));
  await writeFile(join(output, 'catalog.json'), JSON.stringify(report, null, 2));
  console.info(`Catalog captured in ${output}. Missing expected tables: ${report.missingTables.length}.`);
  if (report.missingTables.length || Math.floor(report.version_number / 10000) !== 17) {
    throw new Error('Catalog differs from the eight-table PostgreSQL 17 contract. Review catalog.json.');
  }
  const prismaUrl = new URL(url);
  prismaUrl.searchParams.set('options', '-c default_transaction_read_only=on');
  const prisma = spawnSync(process.execPath, [
    require.resolve('prisma/build/index.js'), 'db', 'pull', '--schema', 'prisma/schema.prisma', '--print',
  ], {
    env: { ...process.env, DATABASE_URL: prismaUrl.toString(), DIRECT_URL: prismaUrl.toString(),
      PGOPTIONS: '-c default_transaction_read_only=on' },
    encoding: 'utf8', timeout: 45000, maxBuffer: 8 * 1024 * 1024,
  });
  if (prisma.status !== 0 || !prisma.stdout.includes('model ')) {
    const code = /\bP\d{4}\b/.exec(prisma.stderr ?? '')?.[0];
    throw new Error(`Prisma db pull failed${code ? ` (${code})` : ''}. Verify the direct endpoint and Prisma engine availability.`);
  }
  await writeFile(join(output, 'schema.prisma'), prisma.stdout);
  console.info('Prisma introspection snapshot saved.');

  const pgDump = process.env.PG_DUMP_PATH || 'pg_dump';
  const version = spawnSync(pgDump, ['--version'], { encoding: 'utf8', timeout: 5000 });
  if (version.status !== 0 || !/^pg_dump \(PostgreSQL\) 17\./.test(version.stdout)) {
    throw new Error('Baseline candidate requires PostgreSQL 17 pg_dump. Catalog and Prisma snapshot are retained.');
  }
  const dumpEnv = { ...process.env };
  for (const name of ['PGHOSTADDR', 'PGSERVICE', 'PGSERVICEFILE', 'PGPASSFILE']) delete dumpEnv[name];
  const dump = spawnSync(pgDump, [
    '--schema-only', '--no-owner', '--no-privileges', '--schema', schema,
  ], {
    env: {
      ...dumpEnv, PGHOST: url.hostname, PGPORT: url.port || '5432',
      PGDATABASE: decodeURIComponent(url.pathname.slice(1)), PGUSER: decodeURIComponent(url.username),
      PGPASSWORD: decodeURIComponent(url.password), PGSSLMODE: url.searchParams.get('sslmode'),
      PGCONNECT_TIMEOUT: '7', PGOPTIONS: '-c default_transaction_read_only=on',
      PGCHANNELBINDING: url.searchParams.get('channel_binding') || 'prefer',
    },
    encoding: 'utf8', timeout: 90000, maxBuffer: 32 * 1024 * 1024,
  });
  if (dump.status !== 0 || !dump.stdout.includes('CREATE TABLE')) {
    const reason = [
      [/certificate|SSL/i, 'TLS or certificate validation'],
      [/channel binding/i, 'channel binding'],
      [/password|authentication/i, 'authentication'],
      [/permission denied/i, 'schema permissions'],
      [/service .* not found/i, 'libpq service settings'],
      [/timed out|timeout/i, 'connection timeout'],
      [/could not translate/i, 'DNS resolution'],
      [/unsupported startup parameter/i, 'unsupported connection options'],
    ].find(([pattern]) => pattern.test(dump.stderr ?? ''))?.[1];
    throw new Error(`Schema-only pg_dump failed${reason ? ` (${reason})` : ''}. Catalog and Prisma snapshot are retained.`);
  }
  await writeFile(join(output, 'baseline.candidate.sql'), migrationSql(dump.stdout, schema));
  console.info('Schema-only SQL candidate saved for review and replay in an isolated PostgreSQL 17 database.');
}

export function migrationSql(dump, schema) {
  // PostgreSQL creates public at initdb, and Prisma can precreate a configured schema.
  const lines = dump.split(/\r?\n/);
  const declaration = lines.findIndex((line) => line === `CREATE SCHEMA ${schema};` ||
    line === `CREATE SCHEMA "${schema}";`);
  if (declaration >= 0) lines[declaration] = `CREATE SCHEMA IF NOT EXISTS "${schema}";`;
  const opening = lines.findIndex((line) => /^\\restrict [a-zA-Z0-9]+$/.test(line));
  if (opening >= 0) {
    const closing = lines.lastIndexOf(lines[opening].replace('\\restrict ', '\\unrestrict '));
    if (closing < opening) throw new Error('The pg_dump restriction markers are incomplete.');
    lines.splice(closing, 1);
    lines.splice(opening, 1);
  }
  // The migration runner uses its original search path to update its history table.
  return `${lines.join('\n').trimEnd()}\n\nRESET search_path;\n`;
}

if (import.meta.main) {
  void main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Database audit failed.');
    process.exitCode = 1;
  });
}

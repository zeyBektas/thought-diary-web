import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { runCounselorApplicationSuite } from './counselor-application-suite.mjs';
import { runAdminCounselorReviewSuite } from './admin-counselor-review-suite.mjs';
import { runAdminOrganizationSuite } from './admin-organization-suite.mjs';
import { runOrganizationContextSuite } from './organization-context-suite.mjs';
import { runOrganizationMembershipSuite } from './organization-membership-suite.mjs';
import { runSharingSuite } from './sharing-suite.mjs';
import { runInvitationSuite } from './invitation-suite.mjs';

const frontend = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const backend = resolve(frontend, '../thought-diary');
const requireBackend = createRequire(join(backend, 'package.json'));
const { Client } = requireBackend('pg');
const bcrypt = requireBackend('bcrypt');
const marker = randomBytes(24).toString('hex');
const name = `thought-diary-browser-${randomUUID()}`;
const user = `test_${randomBytes(8).toString('hex')}`;
const database = `browser_${randomBytes(8).toString('hex')}`;
const password = randomBytes(32).toString('hex');
const accountPassword = randomBytes(18).toString('hex');
const temp = mkdtempSync(join(tmpdir(), 'thought-diary-browser-'));
const safeEnv = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, DOCKER_HOST: process.env.DOCKER_HOST, DOCKER_CONTEXT: process.env.DOCKER_CONTEXT };
const children = [];
let containerId = '';
let browser;
let interrupted = false;
let stage = 'startup';
let backendPort;
let frontendPort;
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { interrupted = true; for (const child of children) child.kill('SIGTERM'); });

function command(executable, args, env = safeEnv, cwd = temp) {
  const result = spawnSync(executable, args, { env, cwd, encoding: 'utf8' });
  if (result.status !== 0 || result.error) throw new Error(`${executable} failed (exit ${result.status ?? 'unknown'}).`);
  return result.stdout.trim();
}
async function freePort() {
  return await new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close((error) => error ? reject(error) : resolvePort(port));
    });
  });
}
function start(executable, args, env, cwd, capture) {
  const child = spawn(executable, args, { cwd, env, stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'ignore' });
  if (capture) for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => capture(chunk.toString()));
  children.push(child);
  child.on('error', () => {});
  return child;
}
async function waitReady(url, child) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (interrupted || child.exitCode !== null || child.signalCode || child.spawnfile === undefined) throw new Error('Test server exited before readiness.');
    try { const response = await fetch(url, { signal: AbortSignal.timeout(1000) }); if (response.ok) return; } catch { /* wait for startup */ }
    await new Promise((done) => setTimeout(done, 250));
  }
  throw new Error('Test server readiness timed out.');
}
function verifyListener(port, child) {
  const listeners = command('lsof', ['-nP', '-t', `-iTCP:${port}`, '-sTCP:LISTEN']).split('\n');
  if (listeners.length !== 1 || !/^\d+$/.test(listeners[0])) throw new Error('Test port ownership verification failed.');
  let pid = Number(listeners[0]);
  for (let depth = 0; depth < 10 && pid > 1; depth++) {
    if (pid === child.pid) return;
    const parent = command('ps', ['-o', 'ppid=', '-p', String(pid)]);
    if (!/^\d+$/.test(parent)) break;
    pid = Number(parent);
  }
  throw new Error('Test port is owned by an unrelated process.');
}
function verifyContainer(requirePort = true) {
  const inspected = JSON.parse(command('docker', ['inspect', containerId]))[0];
  const ports = inspected?.NetworkSettings?.Ports?.['5432/tcp'];
  if (inspected?.Id !== containerId || inspected?.Name !== `/${name}` || inspected?.Config?.Labels?.['thought-diary.browser'] !== marker || !inspected?.Config?.Env?.includes(`POSTGRES_USER=${user}`) || !inspected?.Config?.Env?.includes(`POSTGRES_PASSWORD=${password}`) || !inspected?.Config?.Env?.includes(`POSTGRES_DB=${database}`)) throw new Error('Disposable container identity verification failed.');
  if (!requirePort) return;
  if (ports?.length !== 1 || ports[0].HostIp !== '127.0.0.1' || !/^\d+$/.test(ports[0].HostPort) || ports[0].HostPort === '15434') throw new Error('Disposable container endpoint verification failed.');
  return ports[0].HostPort;
}

try {
  if (process.env.DATABASE_URL || process.env.NODE_ENV === 'production') throw new Error('Unset DATABASE_URL and production NODE_ENV before running.');
  stage = 'fresh backend build';
  const backendBuild = join(temp, 'backend');
  const dist = join(backendBuild, 'dist');
  mkdirSync(backendBuild);
  symlinkSync(join(backend, 'node_modules'), join(backendBuild, 'node_modules'), 'dir');
  const schema = (path) => readFileSync(path, 'utf8').replace(/\s+/g, '');
  if (schema(join(backend, 'prisma/schema.prisma')) !== schema(join(backend, 'node_modules/.prisma/client/schema.prisma'))) {
    throw new Error('The installed backend Prisma client does not match the backend schema.');
  }
  command(process.execPath, [join(backend, 'node_modules/typescript/bin/tsc'), '--project', join(backend, 'tsconfig.build.json'), '--rootDir', backend, '--outDir', dist, '--incremental', 'false']);
  console.log('Built current backend sources in the disposable directory.');
  stage = 'disposable PostgreSQL startup';
  containerId = command('docker', ['create', '--name', name, '--label', `thought-diary.browser=${marker}`, '-e', 'POSTGRES_USER', '-e', 'POSTGRES_PASSWORD', '-e', 'POSTGRES_DB', '-p', '127.0.0.1::5432', '--tmpfs', '/var/lib/postgresql/data', 'postgres:16'], { ...safeEnv, POSTGRES_USER: user, POSTGRES_PASSWORD: password, POSTGRES_DB: database });
  if (!/^[a-f0-9]{64}$/.test(containerId)) throw new Error('Invalid created container ID.');
  command('docker', ['start', containerId]);
  const dbPort = verifyContainer();
  for (let attempt = 0; ; attempt++) {
    if (interrupted || attempt >= 60) throw new Error('Disposable database readiness failed.');
    if (spawnSync('docker', ['exec', containerId, 'pg_isready', '-U', user, '-d', database], { env: safeEnv, stdio: 'ignore' }).status === 0) break;
    await new Promise((done) => setTimeout(done, 500));
  }
  if (verifyContainer() !== dbPort) throw new Error('Disposable database endpoint changed.');
  const dbUrl = `postgresql://${user}:${password}@127.0.0.1:${dbPort}/${database}?schema=public`;
  const mailDir = join(temp, 'mail');
  const testEnv = { ...safeEnv, NODE_ENV: 'test', DATABASE_URL: dbUrl, JWT_ACCESS_SECRET: randomBytes(32).toString('hex'), JWT_REFRESH_SECRET: randomBytes(32).toString('hex'), MAIL_DELIVERY: 'local', LOCAL_MAIL_DIR: mailDir };
  const client = new Client({ connectionString: dbUrl });
  const assertDatabase = async () => {
    const { rows: [target] } = await client.query('SELECT current_database() AS db, current_user AS username');
    if (target.db !== database || target.username !== user || verifyContainer() !== dbPort) {
      throw new Error('Disposable PostgreSQL connection verification failed.');
    }
  };
  stage = 'migration replay';
  try {
    await client.connect();
    await assertDatabase();
    command(process.execPath, [join(backend, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy', '--config', join(backend, 'prisma.config.ts')], testEnv);
    await assertDatabase();
    console.log('Verified isolated PostgreSQL endpoint and replayed migrations.');
    stage = 'synthetic fixtures';
    const hash = await bcrypt.hash(accountPassword, 10);
    const roles = new Map();
    for (const code of ['CLIENT', 'COUNSELOR', 'PLATFORM_ADMIN', 'ADMIN']) {
      const id = randomUUID();
      await client.query('INSERT INTO roles (id, code, "createdAt", "updatedAt") VALUES ($1, $2, NOW(), NOW())', [id, code]);
      roles.set(code, id);
    }
    const adminId = randomUUID();
    for (const [email, assignments, firstName, approved] of [
      ['admin@example.test', ['PLATFORM_ADMIN'], 'Admin', false],
      ['applicant@example.test', ['CLIENT'], 'Applicant', false],
      ['client@example.test', ['CLIENT'], 'Synthetic', false],
      ['counselor@example.test', ['COUNSELOR'], 'CounselorA', true],
      ['other-counselor@example.test', ['COUNSELOR'], 'CounselorB', true],
      ['dual-role@example.test', ['CLIENT', 'COUNSELOR'], 'Dual', true],
      ['pending@example.test', ['COUNSELOR'], 'Pending', false],
      ['review-applicant@example.test', ['CLIENT'], 'Review Applicant', false],
      ['legacy-admin@example.test', ['ADMIN'], 'Legacy Admin', false],
      ['org-admin@example.test', ['CLIENT'], 'Organization Admin', false],
      ['context-none@example.test', ['CLIENT'], 'Personal Context', false],
      ['context-single@example.test', ['CLIENT'], 'Single Context', false],
      ['context-multiple@example.test', ['COUNSELOR'], 'Multiple Context', true],
      ['directory-admin@example.test', ['CLIENT'], 'Directory Admin', false],
      ['directory-peer@example.test', ['CLIENT'], 'Directory Peer', false],
      ['directory-member@example.test', ['COUNSELOR'], 'Directory Member', true],
      ['directory-owner@example.test', ['CLIENT'], 'Directory Owner', false],
    ]) {
      const id = assignments[0] === 'PLATFORM_ADMIN' ? adminId : randomUUID();
      const verified = ['client@example.test', 'counselor@example.test', 'context-single@example.test', 'context-multiple@example.test'].includes(email) || email.startsWith('directory-');
      await client.query(`INSERT INTO users (id, email, "firstName", "lastName", "passwordHash", "roleId", status, "emailVerifiedAt", "createdAt", "updatedAt") VALUES ($1, $2, $3, 'User', $4, $5, 'ACTIVE', CASE WHEN $6 THEN NOW() END, NOW(), NOW())`, [id, email, firstName, hash, roles.get(assignments[0]), verified]);
      for (const role of assignments) {
        await client.query('INSERT INTO user_roles (id, "userId", "roleId", "assignedAt") VALUES ($1, $2, $3, NOW())', [randomUUID(), id, roles.get(role)]);
      }
      if (approved) {
        await client.query(`INSERT INTO counselor_profiles (id, "userId", "approvalStatus", "approvedById", "approvedAt", "createdAt", "updatedAt") VALUES ($1, $2, 'APPROVED', $3, NOW(), NOW(), NOW())`, [randomUUID(), id, adminId]);
      }
      if (email === 'org-admin@example.test') {
        const organizationId = randomUUID();
        await client.query('INSERT INTO organizations (id, name, "createdAt", "updatedAt") VALUES ($1, $2, NOW(), NOW())', [organizationId, 'Synthetic review denial']);
        await client.query('INSERT INTO organization_memberships (id, "organizationId", "userId", permission, "acceptedAt", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, NOW(), NOW(), NOW())', [randomUUID(), organizationId, id, 'ORG_ADMIN']);
      }
    }
  } finally { await client.end(); }
  backendPort = await freePort();
  frontendPort = await freePort();
  while (frontendPort === backendPort) frontendPort = await freePort();
  const origin = `http://localhost:${frontendPort}`;
  const backendUrl = `http://localhost:${backendPort}`;
  const copy = join(temp, 'frontend');
  cpSync(frontend, copy, { recursive: true, filter: (src) => { const rel = src.slice(frontend.length + 1); return !rel || (!['node_modules', '.next', '.git', 'test-results', 'playwright-report'].includes(rel.split('/')[0]) && !rel.split('/').some((part) => part.startsWith('.env'))); } });
  symlinkSync(join(frontend, 'node_modules'), join(copy, 'node_modules'), 'dir');
  stage = 'backend startup';
  let backendLogs = '';
  const backendProcess = start(process.execPath, ['-r', join(backend, 'node_modules/tsconfig-paths/register'), join(dist, 'src/main.js')], { ...testEnv, PORT: String(backendPort), CORS_ORIGIN: origin, TS_NODE_BASEURL: dist, TS_NODE_PROJECT: join(backend, 'tsconfig.json') }, backendBuild, (data) => { backendLogs += data; });
  await waitReady(backendUrl, backendProcess);
  verifyListener(backendPort, backendProcess);
  stage = 'frontend startup';
  const frontendProcess = start(process.execPath, [join(frontend, 'node_modules/next/dist/bin/next'), 'dev', '--webpack', '-p', String(frontendPort), '-H', '127.0.0.1'], { ...safeEnv, NODE_ENV: 'development', NEXT_PUBLIC_API_BASE_URL: backendUrl, NEXT_TELEMETRY_DISABLED: '1' }, copy);
  await waitReady(`${origin}/login`, frontendProcess);
  verifyListener(frontendPort, frontendProcess);
  verifyListener(backendPort, backendProcess);
  stage = 'browser login';
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${origin}/login`);
  await page.getByLabel('Email').fill('client@example.test');
  await page.getByLabel('Password').fill(accountPassword);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(`${origin}/dashboard`);
  await page.getByRole('heading', { name: 'Welcome back, Synthetic.' }).waitFor();
  await context.close();
  if (interrupted) throw new Error('Interrupted.');
  console.log('Isolated browser login smoke test passed.');
  const suites = [
    ['browser invitation suite', runInvitationSuite],
    ['browser counselor application suite', runCounselorApplicationSuite],
    ['browser sharing suite', runSharingSuite],
    ['browser admin counselor review suite', runAdminCounselorReviewSuite],
    ['browser admin organization suite', runAdminOrganizationSuite],
    ['browser organization context suite', runOrganizationContextSuite],
    ['browser organization membership suite', runOrganizationMembershipSuite],
  ];
  for (const [suite, run] of process.env.BROWSER_INVITATIONS_ONLY === '1' ? suites.slice(0, 1) : suites) {
    if (interrupted) throw new Error('Interrupted.');
    try {
      await run({ browser, origin, backendUrl, accountPassword, dbUrl, database, dbUser: user, mailDir, Client, readBackendLogs: () => backendLogs });
    } catch {
      console.error('Isolated browser test failed during ' + suite + '.');
      process.exitCode = 1;
    }
  }
} catch {
  console.error(`Isolated browser smoke test failed during ${stage}.`);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  await Promise.all(children.map((child) => child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : new Promise((done) => { child.once('exit', done); setTimeout(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); }, 3000).unref(); })));
  if (/^[a-f0-9]{64}$/.test(containerId)) {
    try { verifyContainer(false); const removed = command('docker', ['rm', '-f', containerId]); if (removed !== containerId) throw new Error(); console.log('Disposable container removed.'); } catch { console.error(`Disposable container cleanup failed: ${name} (${containerId}).`); process.exitCode = 1; }
  }
  rmSync(temp, { recursive: true, force: true });
  const portsClear = [backendPort, frontendPort].filter(Boolean).every((port) => spawnSync('lsof', ['-nP', '-t', `-iTCP:${port}`, '-sTCP:LISTEN'], { env: safeEnv, stdio: 'ignore' }).status === 1);
  if (!portsClear) { console.error('Test port cleanup could not be verified.'); process.exitCode = 1; }
  else console.log('Owned processes and temporary files cleaned up; test ports are clear.');
}

import { randomBytes, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from '@playwright/test';

export async function runInvitationSuite({ browser, origin, backendUrl, accountPassword, dbUrl, database, dbUser, mailDir, Client, readBackendLogs }) {
  const client = new Client({ connectionString: dbUrl });
  const contexts = [];
  let step = 'database verification';
  const api = async (path, { token, method = 'GET', body, status = 200 } = {}) => {
    const response = await fetch(backendUrl + path, { method, headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body && { 'Content-Type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }) });
    expect(response.status).toBe(status);
    return response.json();
  };
  const login = async (email) => api('/auth/login', { method: 'POST', body: { email, password: accountPassword } });
  const pageFor = async () => { const context = await browser.newContext(); contexts.push(context); return context.newPage(); };
  const mail = async (to, purpose, previous = '') => {
    for (let attempt = 0; attempt < 100; attempt++) {
      let names = [];
      try { names = (await readdir(mailDir)).filter((name) => name.endsWith('.json')).sort().reverse(); } catch { /* outbox not yet created */ }
      for (const name of names) {
        const record = JSON.parse(await readFile(join(mailDir, name), 'utf8'));
        if (record.to === to && record.purpose === purpose && record.link !== previous) return record.link;
      }
      await new Promise((done) => setTimeout(done, 100));
    }
    throw new Error('Captured message unavailable');
  };
  const browseLogin = async (page, email) => {
    await page.goto(`${origin}/login`); await page.getByLabel('Email').fill(email); await page.getByLabel('Password').fill(accountPassword);
    await page.getByRole('button', { name: 'Sign in' }).click(); await page.waitForURL(/dashboard/);
  };
  const inspectNoGrants = async (id, orgId) => {
    const result = await client.query(`SELECT permission, (SELECT count(*)::int FROM care_relationships WHERE "clientId" = $1 OR "counselorId" = $1) AS relationships, (SELECT count(*)::int FROM journal_shares s JOIN journals j ON j.id = s."journalId" WHERE j."userId" = $1) AS shares FROM organization_memberships WHERE "userId" = $1 AND "organizationId" = $2 AND status = 'ACTIVE'`, [id, orgId]);
    expect(result.rows).toEqual([{ permission: 'MEMBER', relationships: 0, shares: 0 }]);
  };
  try {
    await client.connect();
    const identity = (await client.query('SELECT current_database() AS db, current_user AS username')).rows[0];
    if (identity.db !== database || identity.username !== dbUser) throw new Error('Unexpected database');
    step = 'synthetic organization setup';
    const admin = await login('admin@example.test');
    const cloneUser = async (source, email, counselor = false) => {
      const id = randomUUID();
      await client.query(`INSERT INTO users (id, email, "firstName", "lastName", "passwordHash", "roleId", status, "emailVerifiedAt", "createdAt", "updatedAt") SELECT $1, $2, "firstName", "lastName", "passwordHash", "roleId", status, "emailVerifiedAt", NOW(), NOW() FROM users WHERE email = $3`, [id, email, source]);
      await client.query('INSERT INTO user_roles (id, "userId", "roleId", "assignedAt") SELECT $1, $2, "roleId", NOW() FROM user_roles WHERE "userId" = (SELECT id FROM users WHERE email = $3) AND "revokedAt" IS NULL', [randomUUID(), id, source]);
      if (counselor) await client.query(`INSERT INTO counselor_profiles (id, "userId", "approvalStatus", "approvedById", "approvedAt", "createdAt", "updatedAt") VALUES ($1, $2, 'APPROVED', $3, NOW(), NOW(), NOW())`, [randomUUID(), id, admin.user.id]);
    };
    const scopedEmail = `${randomUUID()}@example.test`;
    const existingEmail = `${randomUUID()}@example.test`;
    const counselorEmail = `${randomUUID()}@example.test`;
    await cloneUser('directory-admin@example.test', scopedEmail);
    await cloneUser('client@example.test', existingEmail);
    await cloneUser('counselor@example.test', counselorEmail, true);
    const scoped = await login(scopedEmail);
    const org = await api('/admin/organizations', { token: admin.accessToken, method: 'POST', status: 201, body: { name: 'Invitation browser test' } });
    const org2 = await api('/admin/organizations', { token: admin.accessToken, method: 'POST', status: 201, body: { name: 'Invitation second organization' } });
    for (const target of [org, org2]) await client.query('INSERT INTO organization_memberships (id, "organizationId", "userId", permission, "acceptedAt", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, NOW(), NOW(), NOW())', [randomUUID(), target.id, scoped.user.id, 'ORG_ADMIN']);
    const base = `/organizations/${org.id}/invitations`;
    step = 'organization admin creates invitation';
    const manager = await pageFor(); await browseLogin(manager, scopedEmail);
    await manager.getByRole('combobox', { name: 'Organization context' }).first().selectOption(org.id);
    await expect(manager.getByText('Current organization: Invitation browser test', { exact: true }).first()).toBeVisible();
    await manager.getByRole('link', { name: 'Invitations', exact: true }).first().click();
    const newEmail = `${randomUUID()}@example.test`;
    await manager.getByLabel('Email').fill(newEmail);
    await manager.getByRole('button', { name: 'Send invitation' }).click();
    await expect(manager.getByText('Invitation created.')).toBeVisible();
    const inviteLink = await mail(newEmail, 'ORGANIZATION_INVITATION');
    const invitationToken = new URL(inviteLink).hash.slice(7);
    step = 'new invitee registration and verification';
    const invitee = await pageFor();
    const messages = [];
    invitee.on('console', (msg) => messages.push(msg.text()));
    invitee.on('pageerror', (error) => messages.push(error.message));
    await invitee.goto(inviteLink);
    await expect(invitee.getByRole('button', { name: 'Register' })).toBeVisible();
    expect(new URL(invitee.url()).hash).toBe('');
    const stores = await invitee.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }));
    expect(stores).not.toContain(invitationToken);
    await invitee.reload();
    await expect(invitee.getByText(/invalid or unavailable/)).toBeVisible();
    await invitee.goto(inviteLink);
    await expect(invitee.getByRole('button', { name: 'Register' })).toBeVisible();
    await invitee.getByRole('button', { name: 'Register' }).click();
    await invitee.getByLabel('First name').fill('Invited'); await invitee.getByLabel('Last name').fill('Client');
    await invitee.getByLabel('Password').fill(accountPassword);
    await invitee.getByRole('button', { name: 'Continue', exact: true }).click();
    step = 'registration response';
    await expect(invitee.getByText(/If registration is possible/)).toBeVisible();
    await invitee.getByLabel('Email').fill(newEmail); await invitee.getByLabel('Password').fill(accountPassword);
    await invitee.locator('form').getByRole('button', { name: 'Sign in' }).click();
    step = 'invitee sign in';
    await expect(invitee.getByText(`Signed in as ${newEmail}.`, { exact: false })).toBeVisible();
    await invitee.getByRole('button', { name: 'Accept invitation' }).click();
    step = 'unverified acceptance denial';
    await expect(invitee.getByText(/request could not be completed/i)).toBeVisible();
    await invitee.getByRole('button', { name: 'Request email verification' }).click();
    step = 'verification request';
    await expect(invitee.getByText(/Verification email sent/)).toBeVisible();
    const verificationLink = await mail(newEmail, 'EMAIL_VERIFICATION');
    const verificationToken = new URL(verificationLink).hash.slice(7);
    const verify = await invitee.context().newPage(); await verify.goto(verificationLink);
    step = 'verification sign in';
    await expect.poll(async () => (await verify.getByLabel('Email').isVisible()) || (await verify.getByRole('button', { name: 'Verify email' }).isVisible())).toBe(true);
    if (await verify.getByLabel('Email').isVisible()) {
      await verify.getByLabel('Email').fill(newEmail); await verify.getByLabel('Password').fill(accountPassword);
      await verify.getByRole('button', { name: 'Sign in' }).click();
    }
    await expect(verify.getByRole('button', { name: 'Verify email' })).toBeVisible();
    expect(new URL(verify.url()).hash).toBe('');
    await verify.getByRole('button', { name: 'Verify email' }).click();
    step = 'verification confirmation';
    await expect(verify.getByText(/Email verified/)).toBeVisible();
    const verificationStores = await verify.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }));
    expect(verificationStores).not.toContain(verificationToken);
    await invitee.bringToFront();
    // Re-entry from the original email also covers refresh or browser-tab loss.
    await invitee.goto(inviteLink);
    await expect(invitee.getByRole('button', { name: 'Accept invitation' })).toBeVisible();
    await invitee.getByRole('button', { name: 'Accept invitation' }).click();
    step = 'verified acceptance';
    await expect(invitee.getByText(/Invitation accepted/)).toBeVisible();
    step = 'validated organization context';
    await expect(invitee.getByText('Current organization: Invitation browser test')).toBeVisible();
    await invitee.getByRole('combobox', { name: 'Organization context' }).selectOption(org.id);
    await expect(invitee.getByText('Current organization: Invitation browser test')).toBeVisible();
    const newUser = (await client.query('SELECT id FROM users WHERE email = $1', [newEmail])).rows[0];
    await inspectNoGrants(newUser.id, org.id);
    expect(messages.join('\n')).not.toContain(invitationToken); expect(messages.join('\n')).not.toContain(verificationToken);
    expect(readBackendLogs()).not.toContain(invitationToken); expect(readBackendLogs()).not.toContain(verificationToken);
    const audit = JSON.stringify((await client.query('SELECT action, metadata FROM audit_logs WHERE "organizationId" = $1', [org.id])).rows);
    expect(audit).not.toContain(invitationToken); expect(audit).not.toContain(verificationToken);
    console.log('PASS new invitee registration, verification, acceptance and validated context');
    step = 'existing user acceptance';
    const existingUserBefore = await login(existingEmail);
    const before = (await client.query('SELECT "roleId", "firstName", "lastName" FROM users WHERE id = $1', [existingUserBefore.user.id])).rows[0];
    const rolesBefore = (await client.query('SELECT "roleId", "revokedAt" FROM user_roles WHERE "userId" = $1 ORDER BY "roleId"', [existingUserBefore.user.id])).rows;
    await manager.getByLabel('Email').fill(existingEmail); await manager.getByRole('button', { name: 'Send invitation' }).click();
    const existingLink = await mail(existingEmail, 'ORGANIZATION_INVITATION');
    const existingToken = new URL(existingLink).hash.slice(7);
    const chosenPassword = randomBytes(24).toString('hex');
    const existingRegistration = await api('/organizations/invitations/register', { method: 'POST', status: 202, body: { token: existingToken, firstName: 'Synthetic', lastName: 'User', password: chosenPassword } });
    expect(existingRegistration).toEqual({ message: 'If registration is possible, sign in and verify your email to continue.' });
    // The generic registration response does not make subsequent credential
    // behavior equivalent: an existing account keeps its original password.
    await api('/auth/login', { method: 'POST', status: 401, body: { email: existingEmail, password: chosenPassword } });
    const existing = await pageFor(); await existing.goto(existingLink);
    await existing.getByLabel('Email').fill(existingEmail); await existing.getByLabel('Password').fill(accountPassword);
    await existing.locator('form').getByRole('button', { name: 'Sign in' }).click();
    await existing.getByRole('button', { name: 'Accept invitation' }).click();
    await expect(existing.getByText(/Invitation accepted/)).toBeVisible();
    const existingUser = await login(existingEmail);
    const memberships = await api('/organizations/memberships/me', { token: existingUser.accessToken });
    expect(memberships.some((item) => item.organizationId === org.id && item.permission === 'MEMBER')).toBe(true);
    expect((await client.query('SELECT "roleId", "firstName", "lastName" FROM users WHERE id = $1', [existingUser.user.id])).rows[0]).toEqual(before);
    expect((await client.query('SELECT "roleId", "revokedAt" FROM user_roles WHERE "userId" = $1 ORDER BY "roleId"', [existingUser.user.id])).rows).toEqual(rolesBefore);
    console.log('PASS existing verified user acceptance');
    step = 'terminal and rotated invitation links';
    const create = (email, type = 'CLIENT') => api(base, { token: scoped.accessToken, method: 'POST', status: 201, body: { email, type } });
    const random = randomBytes(32).toString('base64url');
    const invalid = await pageFor(); await invalid.goto(`${origin}/invitations/accept#token=${random}`);
    await expect(invalid.getByText(/invalid or unavailable/)).toBeVisible();
    const cancelledEmail = `${randomUUID()}@example.test`; const cancelled = await create(cancelledEmail); const cancelledLink = await mail(cancelledEmail, 'ORGANIZATION_INVITATION');
    await api(`${base}/${cancelled.id}/revoke`, { token: scoped.accessToken, method: 'POST' });
    await invalid.goto(cancelledLink); await expect(invalid.getByText(/has been cancelled/)).toBeVisible();
    const expiredEmail = `${randomUUID()}@example.test`; const expired = await create(expiredEmail); const expiredLink = await mail(expiredEmail, 'ORGANIZATION_INVITATION');
    await client.query('UPDATE organization_invitations SET "expiresAt" = NOW() - INTERVAL \'1 day\' WHERE id = $1', [expired.id]);
    await invalid.goto(expiredLink); await expect(invalid.getByText(/has expired/)).toBeVisible();
    const rotatedEmail = `${randomUUID()}@example.test`; const rotated = await create(rotatedEmail); const oldLink = await mail(rotatedEmail, 'ORGANIZATION_INVITATION');
    await api(`${base}/${rotated.id}/resend`, { token: scoped.accessToken, method: 'POST' });
    const newLink = await mail(rotatedEmail, 'ORGANIZATION_INVITATION', oldLink);
    await invalid.goto(oldLink); await expect(invalid.getByText(/invalid or unavailable/)).toBeVisible();
    await invalid.goto(newLink); await expect(invalid.getByRole('button', { name: 'Register' })).toBeVisible();
    await invalid.goto(existingLink); await expect(invalid.getByText(/already been used/)).toBeVisible();
    expect((await client.query('SELECT count(*)::int AS count FROM users WHERE email = ANY($1)', [[cancelledEmail, expiredEmail, rotatedEmail]])).rows[0].count).toBe(0);
    console.log('PASS invalid, expired, cancelled, used and resent invitation feedback');
    step = 'authorization and scoped controls';
    const globalPage = await pageFor(); await browseLogin(globalPage, 'admin@example.test');
    step = 'platform invitation listing';
    await globalPage.goto(`${origin}/admin/organizations/${org.id}/invitations`);
    await expect(globalPage.getByText(existingEmail, { exact: false })).toBeVisible();
    const duplicateEmail = `${randomUUID()}@example.test`;
    step = 'platform duplicate submission';
    await globalPage.getByLabel('Email').fill(duplicateEmail);
    await globalPage.getByRole('button', { name: 'Send invitation' }).evaluate((button) => { button.click(); button.click(); });
    await expect(globalPage.getByText('Invitation created.')).toBeVisible();
    expect((await client.query('SELECT count(*)::int AS count FROM organization_invitations WHERE "organizationId" = $1 AND email = $2', [org.id, duplicateEmail])).rows[0].count).toBe(1);
    const ordinary = await login(existingEmail);
    step = 'unauthorized invitation operations';
    for (const [path, method, body] of [[base, 'GET'], [base, 'POST', { email: `${randomUUID()}@example.test`, type: 'CLIENT' }], [`${base}/${rotated.id}/resend`, 'POST'], [`${base}/${rotated.id}/revoke`, 'POST']]) await api(path, { token: ordinary.accessToken, method, body, status: 403 });
    let release;
    let intercepted;
    const waiting = new Promise((resolve) => { intercepted = resolve; });
    const gate = new Promise((resolve) => { release = resolve; });
    await manager.bringToFront();
    await manager.goto(`${origin}/organizations/${org.id}/invitations`);
    await expect(manager.getByText(newEmail, { exact: false })).toBeVisible();
    await expect(manager.getByRole('button', { name: 'Refresh invitations' })).toBeEnabled();
    await manager.route(`${backendUrl}${base}`, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch(); intercepted(); await gate;
      await route.fulfill({ response }).catch(() => {});
    });
    step = 'stale response refresh click';
    step = 'stale response interception';
    // Focus reconciliation can temporarily disable refresh. Retry the click
    // until either it or a background refresh reaches the interception gate.
    let caught = false;
    for (let attempt = 0; attempt < 100 && !caught; attempt++) {
      await manager.getByRole('button', { name: 'Refresh invitations' }).evaluate((button) => { if (!button.disabled) button.click(); });
      caught = await Promise.race([waiting.then(() => true), new Promise((resolve) => setTimeout(() => resolve(false), 100))]);
    }
    if (!caught) throw new Error('Invitation refresh was not intercepted');
    step = 'stale response context switch';
    await manager.getByRole('combobox', { name: 'Organization context' }).first().selectOption(org2.id);
    release();
    step = 'stale response visibility';
    await expect(manager.getByText('Select this organization with an active Organization Admin membership.')).toBeVisible();
    await expect(manager.getByText(newEmail, { exact: true })).toHaveCount(0);
    await manager.unroute(`${backendUrl}${base}`);
    const badCounselor = await api(base, { token: scoped.accessToken, method: 'POST', status: 409, body: { email: 'pending@example.test', type: 'COUNSELOR' } });
    expect(JSON.stringify(badCounselor)).not.toContain('PLATFORM_ADMIN');
    console.log('PASS scoped administrator and unauthorized API controls');
    step = 'approved counselor invitation';
    const counselor = await create(counselorEmail, 'COUNSELOR');
    expect(counselor.type).toBe('COUNSELOR');
    const counselorLink = await mail(counselorEmail, 'ORGANIZATION_INVITATION');
    const counselorPage = await pageFor(); await counselorPage.goto(counselorLink);
    await counselorPage.getByLabel('Email').fill(counselorEmail); await counselorPage.getByLabel('Password').fill(accountPassword);
    await counselorPage.locator('form').getByRole('button', { name: 'Sign in' }).click();
    await counselorPage.getByRole('button', { name: 'Accept invitation' }).click();
    await expect(counselorPage.getByText(/Invitation accepted/)).toBeVisible();
    const counselorId = (await login(counselorEmail)).user.id;
    const membership = (await client.query('SELECT permission FROM organization_memberships WHERE "organizationId" = $1 AND "userId" = $2 AND status = \'ACTIVE\'', [org.id, counselorId])).rows;
    expect(membership).toEqual([{ permission: 'MEMBER' }]);
    await inspectNoGrants(counselorId, org.id);
    console.log('PASS approved counselor acceptance and ineligible counselor denial');
  } catch (error) {
    // Browser errors can embed the visited URL, including a secret fragment.
    console.error(`Invitation browser suite failed at ${step}.`);
    throw error;
  } finally { for (const context of contexts) await context.close(); await client.end(); }
}

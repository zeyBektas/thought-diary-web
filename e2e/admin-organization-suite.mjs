import { expect } from '@playwright/test';

export async function runAdminOrganizationSuite({ browser, origin, backendUrl, accountPassword }) {
  const organizationPath = '/admin/organizations';
  const name = 'Synthetic organization lifecycle';
  const contexts = [];
  let step = 'initialization';

  async function api(path, { token, method = 'GET', body, status = 200 } = {}) {
    const response = await fetch(backendUrl + path, {
      method,
      headers: {
        ...(token && { Authorization: 'Bearer ' + token }),
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    expect(response.status).toBe(status);
    return response.json();
  }

  const loginApi = (email) => api('/auth/login', { method: 'POST', body: { email, password: accountPassword } });
  const button = (page, label) => page.getByRole('button', { name: label, exact: true });
  const record = (page) => page.getByRole('listitem').filter({ has: page.getByRole('link', { name, exact: true }) });

  async function loginPage(email) {
    const context = await browser.newContext();
    contexts.push(context);
    const page = await context.newPage();
    await page.goto(origin + '/login', { waitUntil: 'networkidle' });
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(accountPassword);
    await button(page, 'Sign in').click();
    await page.waitForURL(/\/dashboard$/);
    return page;
  }

  try {
    step = 'create and read an organization';
    const page = await loginPage('admin@example.test');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('link', { name: 'Organization management' }).click();
    await button(page, 'Create organization').click();
    await expect(page.getByText(/does not create a membership or assign an Organization Admin/)).toBeVisible();
    await page.getByLabel('Name', { exact: true }).fill(name);
    await page.getByLabel('Description (optional)').fill('Synthetic description for testing');
    await page.getByLabel('Website (optional)').fill('https://organization.example.test');
    await button(page, 'Create').click();
    await expect(record(page)).toContainText('Active');
    await page.getByRole('link', { name, exact: true }).click();
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    await expect(page.getByText('https://organization.example.test')).toBeVisible();
    const detailPath = new URL(page.url()).pathname;
    const organizationId = detailPath.slice(organizationPath.length + 1);
    expect(organizationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    step = 'deny legacy, scoped, and ordinary accounts';
    for (const email of ['legacy-admin@example.test', 'org-admin@example.test', 'client@example.test']) {
      const deniedPage = await loginPage(email);
      await expect(deniedPage.getByRole('link', { name: 'Organization management' })).toHaveCount(0);
      let requests = 0;
      deniedPage.on('request', (request) => { if (request.url().startsWith(backendUrl + organizationPath)) requests += 1; });
      for (const path of [organizationPath, detailPath]) {
        await deniedPage.goto(origin + path);
        await expect(deniedPage.getByText('You do not have access to this area.')).toBeVisible();
      }
      expect(requests).toBe(0);
      await deniedPage.context().close();
      const { accessToken: token } = await loginApi(email);
      if (email === 'org-admin@example.test') {
        const memberships = await api('/organizations/memberships/me', { token });
        expect(memberships).toEqual(expect.arrayContaining([expect.objectContaining({
          permission: 'ORG_ADMIN', status: 'ACTIVE', acceptedAt: expect.any(String),
        })]));
      }
      await api(organizationPath, { token, status: 403 });
      await api(detailPath, { token, status: 403 });
      await api(organizationPath, { token, method: 'POST', body: { name: 'Denied synthetic organization' }, status: 403 });
      for (const action of ['suspend', 'reactivate']) {
        await api(detailPath + '/' + action, { token, method: 'POST', body: { reason: 'Denied synthetic decision' }, status: 403 });
      }
    }

    step = 'set up scoped and independent relationships and grants';
    const { accessToken: adminToken } = await loginApi('admin@example.test');
    const { accessToken: ownerToken, user: owner } = await loginApi('client@example.test');
    const { accessToken: counselorToken, user: counselor } = await loginApi('counselor@example.test');
    const membersPath = '/organizations/' + organizationId + '/memberships';
    expect(await api(membersPath, { token: adminToken })).toEqual([]);
    for (const userId of [owner.id, counselor.id]) {
      await api(detailPath + '/memberships', { token: adminToken, method: 'POST', body: { userId, reason: 'Synthetic grant fixture' }, status: 201 });
    }
    async function fixture({ accessToken, user }, scope) {
      const relationship = await api('/relationships', {
        token: counselorToken, method: 'POST', status: 201, body: { clientId: user.id, ...(scope && { organizationId: scope }) },
      });
      await api('/relationships/' + relationship.id, { token: accessToken, method: 'PATCH', body: { status: 'ACTIVE' } });
      const diary = await api('/diaries', {
        token: accessToken, method: 'POST', status: 201,
        body: { entryType: 'FREE_JOURNAL', visibility: 'COUNSELOR', content: { text: 'Synthetic organization regression' }, recipientRelationshipIds: [relationship.id] },
      });
      return { relationship, sharesPath: `/diaries/${diary.id}/shares`, readPath: `/counselor/diaries/${diary.id}` };
    }

    // Use a separate pair for the independent relationship; earlier suites also create independent relationships.
    const scoped = await fixture({ accessToken: ownerToken, user: owner }, organizationId);
    const independentOwner = await loginApi('org-admin@example.test');
    const independent = await fixture(independentOwner);
    const beforeIndependent = await api(independent.sharesPath, { token: independentOwner.accessToken });
    expect(beforeIndependent.recipients.map(({ relationshipId }) => relationshipId)).toEqual([independent.relationship.id]);
    const beforeScoped = await api(scoped.sharesPath, { token: ownerToken });
    expect(beforeScoped.recipients.map(({ relationshipId }) => relationshipId)).toEqual([scoped.relationship.id]);
    await api(scoped.readPath, { token: counselorToken });

    step = 'suspend and verify scoped grant revocation';
    await button(page, 'Suspend').click();
    const suspension = page.getByRole('dialog', { name: 'Suspend ' + name });
    await expect(suspension.getByText('Current organization status: Active')).toBeVisible();
    await expect(suspension.getByText(/revokes organization-associated diary-sharing grants/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await suspension.getByLabel('Reason').fill('Temporary organization review');
    await button(suspension, 'Confirm suspend').click();
    await expect(page.getByRole('status').filter({ hasText: 'Organization suspended. Organization-associated diary-sharing grants were revoked.' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Lifecycle history' })).toBeVisible();
    await expect(page.getByText('Reason: Temporary organization review', { exact: true })).toBeVisible();
    const afterSuspension = await api(scoped.sharesPath, { token: ownerToken });
    expect(afterSuspension.recipients).toEqual([]);
    expect(afterSuspension.shareVersion).not.toBe(beforeScoped.shareVersion);
    await api(scoped.readPath, { token: counselorToken, status: 404 });
    await api(independent.readPath, { token: counselorToken });
    expect(await api(independent.sharesPath, { token: independentOwner.accessToken })).toEqual(beforeIndependent);

    step = 'reactivate without restoring revoked grants';
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole('link', { name: 'Back to organizations' }).click();
    await expect(record(page)).toContainText('Suspended');
    await page.getByRole('link', { name, exact: true }).click();
    await button(page, 'Reactivate').click();
    const reactivation = page.getByRole('dialog', { name: 'Reactivate ' + name });
    await expect(reactivation.getByText('Current organization status: Suspended')).toBeVisible();
    await expect(reactivation.getByText(/does not restore previously revoked diary-sharing grants/)).toBeVisible();
    await reactivation.getByLabel('Reason').fill('Organization review complete');
    await button(reactivation, 'Confirm reactivate').click();
    await expect(page.getByRole('status').filter({ hasText: 'Organization reactivated. Previously revoked grants were not restored.' })).toBeVisible();
    await expect(page.getByText('Reason: Organization review complete', { exact: true })).toBeVisible();
    await expect(page.getByText('Last reactivated')).toBeVisible();
    expect(await api(scoped.sharesPath, { token: ownerToken })).toEqual(afterSuspension);
    expect(await api(independent.sharesPath, { token: independentOwner.accessToken })).toEqual(beforeIndependent);
    await api(scoped.readPath, { token: counselorToken, status: 404 });
    await api(independent.readPath, { token: counselorToken });
    const relationships = await api('/relationships', { token: counselorToken });
    expect(relationships).toEqual(expect.arrayContaining([scoped.relationship, independent.relationship].map(({ id }) => expect.objectContaining({ id, status: 'ACTIVE' }))));
    console.log('PASS organization creation, admin denial, lifecycle, scoped grant revocation and non-restoration');
  } catch {
    console.error('Organization browser flow failed during ' + step + '.');
    throw new Error('Organization browser flow failed.');
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
}

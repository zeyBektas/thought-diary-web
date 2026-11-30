import { expect } from '@playwright/test';

export async function runOrganizationContextSuite({ browser, origin, backendUrl, accountPassword }) {
  const membershipsPath = '/organizations/memberships/me';
  const contexts = [];
  const releaseGates = [];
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
  const current = (page, organization) => page.getByText(`Current organization: ${organization.name}`, { exact: true });
  const selector = (page) => page.getByRole('combobox', { name: 'Organization context' });
  const memberPath = (organization) => '/organizations/' + organization.id;
  const preferenceKey = (id) => 'thought-diary.organization-preference:' + id;

  async function signIn(page, email) {
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(accountPassword);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(/\/dashboard$/);
  }

  async function loginPage(email) {
    const context = await browser.newContext();
    contexts.push(context);
    const page = await context.newPage();
    await page.goto(origin + '/login');
    await signIn(page, email);
    return page;
  }

  async function holdValidation(page, organization) {
    const url = backendUrl + memberPath(organization);
    let release;
    const gate = new Promise((done) => { release = done; });
    releaseGates.push(release);
    let finish;
    const finished = new Promise((done) => { finish = done; });
    let received;
    const status = new Promise((done) => { received = done; });
    await page.route(url, async (route) => {
      try {
        const response = await route.fetch();
        received(response.status());
        await gate;
        await route.fulfill({ response });
      } catch {
        // The browser may cancel a superseded fetch before the late reply can be delivered.
        received(null);
      } finally {
        finish();
      }
    }, { times: 1 });
    return { started: page.waitForRequest((request) => request.url() === url && request.method() === 'GET'), status, release, finished };
  }

  try {
    step = 'disposable organization fixtures';
    const admin = await loginApi('admin@example.test');
    const none = await loginApi('context-none@example.test');
    const single = await loginApi('context-single@example.test');
    const multiple = await loginApi('context-multiple@example.test');
    const create = (name) => api('/admin/organizations', { token: admin.accessToken, method: 'POST', body: { name }, status: 201 });
    const alpha = await create('Context Alpha');
    const beta = await create('Context Beta');
    const outside = await create('Context Outside');
    const admit = (organization, account) => api('/admin' + memberPath(organization) + '/memberships', {
      token: admin.accessToken, method: 'POST', body: { userId: account.user.id, reason: 'Synthetic context fixture' }, status: 201,
    });
    const singleEpisode = await admit(alpha, single);
    await admit(alpha, multiple);
    await admit(beta, multiple);

    step = 'no memberships and direct access denial';
    expect(await api(membershipsPath, { token: none.accessToken })).toEqual([]);
    const nonePage = await loginPage('context-none@example.test');
    await expect(nonePage.getByRole('heading', { name: 'Welcome back, Personal Context.' })).toBeVisible();
    await expect(nonePage.getByText('Loading organizations...')).toHaveCount(0);
    await expect(selector(nonePage)).toHaveCount(0);
    const direct = await nonePage.request.get(backendUrl + memberPath(outside), { headers: { Authorization: 'Bearer ' + none.accessToken } });
    expect(direct.status()).toBe(403);
    let outsideRequests = 0;
    nonePage.on('request', (request) => { if (request.url() === backendUrl + memberPath(outside)) outsideRequests += 1; });
    await nonePage.evaluate(([key, id]) => sessionStorage.setItem(key, id), [preferenceKey(none.user.id), outside.id]);
    await nonePage.goto(origin + '/dashboard');
    await expect(nonePage.getByRole('alert').filter({ hasText: 'This organization is no longer available to you.' })).toBeVisible();
    await expect(selector(nonePage)).toHaveCount(0);
    expect(outsideRequests).toBe(0);
    expect(await nonePage.evaluate((key) => sessionStorage.getItem(key), preferenceKey(none.user.id))).toBeNull();
    await nonePage.context().close();

    step = 'single membership auto-selection and revocation';
    const singlePage = await loginPage('context-single@example.test');
    await expect(current(singlePage, alpha)).toBeVisible();
    await expect(selector(singlePage)).toHaveValue(alpha.id);
    await api(memberPath(alpha) + '/memberships/' + singleEpisode.id + '/suspend', {
      token: admin.accessToken, method: 'POST', body: { reason: 'Synthetic membership suspension', expectedRevision: singleEpisode.revision },
    });
    await singlePage.getByRole('button', { name: 'Refresh organizations' }).click();
    await expect(singlePage.getByText('This organization is no longer available to you.')).toBeVisible();
    await expect(current(singlePage, alpha)).toHaveCount(0);
    await expect(selector(singlePage)).toHaveCount(0);
    await expect(singlePage.getByRole('button', { name: 'Sign out' })).toBeVisible();
    await singlePage.context().close();

    step = 'multiple memberships, independent context and delayed switching';
    const page = await loginPage('context-multiple@example.test');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(selector(page)).toHaveValue('');
    await selector(page).selectOption(alpha.id);
    await expect(current(page, alpha)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await selector(page).selectOption({ label: 'Independent' });
    await expect(current(page, alpha)).toHaveCount(0);
    expect(await page.evaluate((key) => sessionStorage.getItem(key), preferenceKey(multiple.user.id))).toBeNull();
    await selector(page).selectOption(alpha.id);
    await expect(current(page, alpha)).toBeVisible();
    const delayed = await holdValidation(page, beta);
    await selector(page).selectOption(beta.id);
    await delayed.started;
    expect(await delayed.status).toBe(200);
    await expect(page.getByText('Checking organization access...')).toBeVisible();
    await expect(current(page, alpha)).toHaveCount(0);
    await selector(page).selectOption(alpha.id);
    await expect(current(page, alpha)).toBeVisible();
    delayed.release();
    await delayed.finished;
    await expect(selector(page)).toHaveValue(alpha.id);
    expect(await page.evaluate((key) => sessionStorage.getItem(key), preferenceKey(multiple.user.id))).toBe(alpha.id);
    await selector(page).selectOption(beta.id);
    await expect(current(page, beta)).toBeVisible();
    await page.reload();
    await expect(current(page, beta)).toBeVisible();

    step = 'selected context preserves independent relationship and diary behavior';
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole('textbox', { name: 'Client ID (UUID)' }).fill(none.user.id);
    const creating = page.waitForResponse((response) => response.url() === backendUrl + '/relationships' && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Send request' }).click();
    const created = await creating;
    expect(created.status()).toBe(201);
    expect(created.request().postDataJSON()).toEqual({ clientId: none.user.id });
    const relationship = await created.json();
    expect(relationship.organizationId).toBeNull();
    await api('/relationships/' + relationship.id, { token: none.accessToken, method: 'PATCH', body: { status: 'ACTIVE' } });
    const diary = await api('/diaries', {
      token: none.accessToken, method: 'POST', status: 201,
      body: { entryType: 'FREE_JOURNAL', visibility: 'COUNSELOR', content: { text: 'Synthetic context diary' }, recipientRelationshipIds: [relationship.id] },
    });
    const sharesPath = '/diaries/' + diary.id + '/shares';
    const before = await api(sharesPath, { token: none.accessToken });
    await api('/counselor/diaries/' + diary.id, { token: multiple.accessToken });

    step = 'selected organization suspension';
    await api('/admin' + memberPath(beta) + '/suspend', { token: admin.accessToken, method: 'POST', body: { reason: 'Synthetic organization suspension' } });
    await page.getByRole('button', { name: 'Refresh organizations' }).click();
    await expect(page.getByText('This organization is no longer available to you.')).toBeVisible();
    await expect(selector(page)).toHaveValue('');
    await expect(current(page, beta)).toHaveCount(0);
    expect(await api(sharesPath, { token: none.accessToken })).toEqual(before);
    await api('/counselor/diaries/' + diary.id, { token: multiple.accessToken });

    step = 'account change while validation is pending';
    const oldAccount = await holdValidation(page, alpha);
    await selector(page).selectOption(alpha.id);
    await oldAccount.started;
    expect(await oldAccount.status).toBe(200);
    await expect(page.getByText('Checking organization access...')).toBeVisible();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL(/\/login/);
    await signIn(page, 'context-none@example.test');
    await expect(page.getByRole('heading', { name: 'Welcome back, Personal Context.' })).toBeVisible();
    oldAccount.release();
    await oldAccount.finished;
    await expect(selector(page)).toHaveCount(0);
    await expect(current(page, alpha)).toHaveCount(0);

    step = 'global Platform Admin management without membership';
    expect(await api(membershipsPath, { token: admin.accessToken })).toEqual([]);
    await api(memberPath(alpha), { token: admin.accessToken, status: 403 });
    const adminPage = await loginPage('admin@example.test');
    await expect(selector(adminPage)).toHaveCount(0);
    await adminPage.getByRole('link', { name: 'Organization management' }).click();
    await expect(adminPage.getByRole('link', { name: beta.name, exact: true })).toBeVisible();
    console.log('PASS organization discovery, validated switching, stale responses, account isolation and unchanged diary sharing');
  } catch {
    console.error('Organization context browser flow failed during ' + step + '.');
    throw new Error('Organization context browser flow failed.');
  } finally {
    for (const release of releaseGates) release();
    await Promise.all(contexts.map((context) => context.close()));
  }
}

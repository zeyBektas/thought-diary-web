import { expect } from '@playwright/test';

export async function runCounselorApplicationSuite({ browser, origin, backendUrl, accountPassword }) {
  const context = await browser.newContext();
  let step = 'applicant login and navigation';
  try {
    const page = await context.newPage();
    const applicationUrl = origin + '/counselor-application';
    const button = (name) => page.getByRole('button', { name, exact: true });
    const status = (name) => page.getByRole('heading', { name, exact: true });
    const counselorLink = page.getByRole('link', { name: 'Counselor dashboard' });
    const clientRequests = page.getByRole('region', { name: 'Incoming requests' });
    const submission = (path) => page.waitForResponse((response) =>
      response.request().method() === 'POST' && response.url() === backendUrl + path);

    await page.goto(origin + '/login');
    await page.getByLabel('Email').fill('applicant@example.test');
    await page.getByLabel('Password').fill(accountPassword);
    await button('Sign in').click();
    await page.waitForURL(origin + '/dashboard');
    await expect(clientRequests).toBeVisible();
    await expect(counselorLink).toHaveCount(0);
    await page.getByRole('link', { name: 'Counselor application' }).click();
    await page.waitForURL(applicationUrl);

    step = 'submission and counselor route denial';
    await expect(status('Not submitted')).toBeVisible();
    await page.getByLabel('Professional title (optional)').fill('Counselor in training');
    const submitted = submission('/counselor-applications');
    await button('Apply').click();
    const response = await submitted;
    expect(response.status()).toBe(201);
    const { id } = await response.json();
    await expect(page.getByText('Application submitted.', { exact: true })).toBeVisible();
    await expect(status('Pending review')).toBeVisible();
    await page.goto(origin + '/counselor/diaries');
    await expect(page.getByText('You do not have access to this area.')).toBeVisible();
    await page.goto(applicationUrl);
    await expect(status('Pending review')).toBeVisible();

    step = 'synthetic admin login';
    const login = await fetch(backendUrl + '/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@example.test', password: accountPassword }),
    });
    step += ': HTTP ' + login.status;
    if (!login.ok) throw new Error('Synthetic admin login failed.');
    const { accessToken } = await login.json();
    async function decide(action, body) {
      step = 'admin decision: ' + action;
      const decision = await fetch(backendUrl + '/admin/counselors/' + encodeURIComponent(id) + '/' + action, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + accessToken, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      step += ': HTTP ' + decision.status;
      expect(decision.status).toBe(200);
    }
    const reason = 'Please clarify your professional title.';
    await decide('reject', { reason });
    step = 'applicant status refresh after rejection';
    await button('Refresh status').click();
    await expect(status('Rejected')).toBeVisible();
    await expect(page.getByText(reason, { exact: true })).toBeVisible();
    await expect(button('Save profile')).toHaveCount(0);

    step = 'resubmission without eligibility';
    await page.getByLabel('Professional title (optional)').fill('Associate counselor');
    const resubmitted = submission('/counselor-applications/me/resubmit');
    await button('Resubmit').click();
    expect((await resubmitted).status()).toBe(200);
    await expect(page.getByText('Application resubmitted.', { exact: true })).toBeVisible();
    await expect(status('Pending review')).toBeVisible();
    await expect(page.getByText(reason, { exact: true })).toHaveCount(0);
    await page.goto(origin + '/dashboard');
    await expect(clientRequests).toBeVisible();
    await expect(counselorLink).toHaveCount(0);
    await page.getByRole('link', { name: 'Counselor application' }).click();
    await expect(status('Pending review')).toBeVisible();

    await decide('approve');
    step = 'fresh identity verification after approval';
    let releaseVerification;
    const paused = new Promise((done) => { releaseVerification = done; });
    await page.route('**/auth/me', async (route) => {
      await paused;
      await route.continue();
    }, { times: 1 });
    try {
      await button('Refresh status').click();
      await expect(page.getByText('Checking your session...')).toBeVisible();
      await expect(status('Approved')).toHaveCount(0);
    } finally {
      releaseVerification();
    }
    await expect(status('Approved')).toBeVisible();
    await expect(page.getByLabel('Professional title (optional)')).toHaveValue('Associate counselor');
    await page.getByRole('link', { name: 'Thought Diary' }).click();
    await expect(clientRequests).toBeVisible();
    await expect(counselorLink).toBeVisible();
    await counselorLink.click();
    await page.getByRole('link', { name: 'Professional profile' }).click();
    await expect(status('Approved')).toBeVisible();
    console.log('PASS counselor application, rejection, resubmission and verified approval');
  } catch {
    console.error('Counselor application browser flow failed during ' + step + '.');
    throw new Error('Counselor application browser flow failed.');
  } finally {
    await context.close();
  }
}

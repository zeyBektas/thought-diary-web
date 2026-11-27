import { expect } from '@playwright/test';

export async function runAdminCounselorReviewSuite({ browser, origin, backendUrl, accountPassword }) {
  const reviewPath = '/admin/counselors';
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

  async function loginPage(email) {
    const context = await browser.newContext();
    contexts.push(context);
    const page = await context.newPage();
    await page.goto(origin + '/login');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(accountPassword);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL(/\/(?:counselor\/)?dashboard$/);
    return page;
  }

  const button = (page, name) => page.getByRole('button', { name, exact: true });

  try {
    step = 'create synthetic applications';
    const admin = await loginApi('admin@example.test');
    const applicant = await loginApi('review-applicant@example.test');
    const owner = await loginApi('client@example.test');
    const own = await api('/counselor-applications', { token: admin.accessToken, method: 'POST', body: {}, status: 201 });
    const target = await api('/counselor-applications', {
      token: applicant.accessToken, method: 'POST', body: { professionalTitle: 'Synthetic trainee' }, status: 201,
    });
    const targetPath = reviewPath + '/' + target.id;

    step = 'direct navigation denial';
    for (const email of ['client@example.test', 'counselor@example.test', 'legacy-admin@example.test', 'org-admin@example.test']) {
      const page = await loginPage(email);
      await expect(page.getByRole('link', { name: 'Counselor review' })).toHaveCount(0);
      let reads = 0;
      page.on('request', (request) => { if (request.url().startsWith(backendUrl + reviewPath)) reads += 1; });
      for (const path of [reviewPath, targetPath]) {
        await page.goto(origin + path);
        await expect(page.getByText('You do not have access to this area.')).toBeVisible();
      }
      expect(reads).toBe(0);
      await page.context().close();
    }

    step = 'admin navigation and own profile';
    const page = await loginPage('admin@example.test');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('link', { name: 'Counselor review' }).click();
    await expect(page.getByLabel('Application status')).toHaveValue('PENDING');
    await expect(page.getByRole('link', { name: 'Admin User', exact: true })).toHaveAttribute('href', reviewPath + '/' + own.id);
    await page.getByRole('link', { name: 'Admin User', exact: true }).click();
    await expect(page.getByText('Administrators cannot review their own applications.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Application submitted' })).toBeVisible();
    for (const action of ['Approve', 'Reject', 'Suspend', 'Reinstate']) await expect(button(page, action)).toHaveCount(0);
    await page.getByRole('link', { name: 'Back to counselor review' }).click();
    await page.getByRole('link', { name: 'Review Applicant User', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Review Applicant User', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.setViewportSize({ width: 1280, height: 900 });

    step = 'reject and applicant feedback';
    const rejection = 'Please clarify the professional title.';
    await button(page, 'Reject').click();
    await expect(page.getByText('Current application status: Pending')).toBeVisible();
    await page.getByLabel('Reason').fill(rejection);
    await button(page, 'Confirm reject').click();
    await expect(page.getByText('Application rejected.', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Application rejected', exact: true })).toBeVisible();
    await expect(button(page, 'Approve')).toHaveCount(0);
    const applicantPage = await loginPage('review-applicant@example.test');
    await applicantPage.goto(origin + '/counselor-application');
    await expect(applicantPage.getByText(rejection, { exact: true })).toBeVisible();
    await applicantPage.getByLabel('Professional title (optional)').fill('Synthetic associate counselor');
    await button(applicantPage, 'Resubmit').click();
    await expect(applicantPage.getByText('Application resubmitted.', { exact: true })).toBeVisible();

    step = 'approve and establish an explicit grant';
    await page.goto(origin + targetPath);
    await button(page, 'Approve').click();
    await expect(page.getByText('Current application status: Pending')).toBeVisible();
    await button(page, 'Confirm approve').click();
    await expect(page.getByText('Application approved.', { exact: true })).toBeVisible();
    const relationship = await api('/relationships', {
      token: applicant.accessToken, method: 'POST', body: { clientId: owner.user.id }, status: 201,
    });
    await api('/relationships/' + relationship.id, { token: owner.accessToken, method: 'PATCH', body: { status: 'ACTIVE' } });
    const diary = await api('/diaries', {
      token: owner.accessToken, method: 'POST', status: 201,
      body: { entryType: 'FREE_JOURNAL', visibility: 'COUNSELOR', content: { text: 'Synthetic review grant' }, recipientRelationshipIds: [relationship.id] },
    });
    const sharesPath = '/diaries/' + diary.id + '/shares';
    const sharedDiary = '/counselor/diaries/' + diary.id;
    const before = await api(sharesPath, { token: owner.accessToken });
    expect(before.recipients.map(({ relationshipId }) => relationshipId)).toEqual([relationship.id]);
    await api(sharedDiary, { token: applicant.accessToken });

    step = 'suspend and verify grant deletion';
    await button(page, 'Suspend').click();
    await expect(page.getByText(/revokes this counselor.s existing diary sharing grants/)).toBeVisible();
    await page.getByLabel('Reason').fill('Temporary practice review');
    await button(page, 'Confirm suspend').click();
    await expect(page.getByText('Counselor profile suspended. Existing sharing grants were revoked.')).toBeVisible();
    const suspendedEvent = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Profile suspended' }) });
    await expect(suspendedEvent).toContainText('Grants revoked: 1');
    const suspended = await api(sharesPath, { token: owner.accessToken });
    expect(suspended.recipients).toEqual([]);
    expect(suspended.shareVersion).not.toBe(before.shareVersion);
    await api(sharedDiary, { token: applicant.accessToken, status: 404 });

    step = 'reinstate without restoring access';
    await button(page, 'Reinstate').click();
    await expect(page.getByText(/Previous sharing grants will not be restored/)).toBeVisible();
    await page.getByLabel('Reason').fill('Practice review complete');
    await button(page, 'Confirm reinstate').click();
    await expect(page.getByText('Counselor profile reinstated. Previous sharing grants were not restored.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Profile reinstated' })).toBeVisible();
    expect(await api(sharesPath, { token: owner.accessToken })).toEqual(suspended);
    await api(sharedDiary, { token: applicant.accessToken, status: 404 });
    await api(sharesPath, {
      token: owner.accessToken, method: 'PUT',
      body: { shareVersion: suspended.shareVersion, recipientRelationshipIds: [relationship.id] },
    });
    await api(sharedDiary, { token: applicant.accessToken });
    console.log('PASS admin route denial, self-review, review decisions, audit history and explicit resharing');
  } catch {
    console.error('Admin review browser flow failed during ' + step + '.');
    throw new Error('Admin review browser flow failed.');
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
}

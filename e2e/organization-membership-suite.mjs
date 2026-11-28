import { expect } from '@playwright/test';

export async function runOrganizationMembershipSuite({ browser, origin, backendUrl, accountPassword }) {
  const contexts = [];
  let releaseRoster;
  let step = 'initialization';
  const scopedEmail = 'directory-admin@example.test';
  const memberEmail = 'directory-member@example.test';
  const rosterPath = ({ id }) => `/organizations/${id}/memberships`;
  const globalPath = ({ id }) => `/admin/organizations/${id}`;
  const scopedPath = ({ id }) => `/organizations/${id}/members`;
  const selector = (page) => page.getByRole('combobox', { name: 'Organization context' });
  const current = (page, org) => page.getByText(`Current organization: ${org.name}`, { exact: true });
  const button = (scope, name) => scope.getByRole('button', { name, exact: true });
  const memberRow = (page, name) => page.getByRole('listitem').filter({ has: page.getByRole('heading', { name, exact: true }) });
  const scopeDenial = (page) => page.getByRole('alert').filter({ hasText: 'Select a validated organization' });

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

  const login = (email) => api('/auth/login', { method: 'POST', body: { email, password: accountPassword } });

  async function loginPage(email) {
    const context = await browser.newContext();
    contexts.push(context);
    const page = await context.newPage();
    await page.goto(origin + '/login');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(accountPassword);
    await button(page, 'Sign in').click();
    await page.waitForURL(email === memberEmail ? /\/counselor\/dashboard$/ : /\/dashboard$/);
    return page;
  }

  async function confirm(page, action, name) {
    await button(page, `${action} ${name}`).click();
    const dialog = page.getByRole('dialog', { name: `${action} ${name}` });
    await expect(dialog.getByText(/revokes organization-scoped relationships and diary-sharing grants/)).toBeVisible();
    await dialog.getByLabel('Reason').fill('Synthetic membership lifecycle');
    await button(dialog, `Confirm ${action.toLowerCase()}`).click();
    await expect(page.getByText(`Membership ${action === 'Suspend' ? 'suspended' : 'removed'}.`, { exact: false })).toBeVisible();
  }

  async function leave(page, organization) {
    await button(page, 'Leave organization').click();
    const dialog = page.getByRole('dialog', { name: `Leave ${organization.name}` });
    await expect(dialog.getByText(/Rejoining creates a new membership/)).toBeVisible();
    await expect(dialog.getByLabel('Reason')).toHaveCount(0);
    const response = page.waitForResponse((result) => result.url() === `${backendUrl}${rosterPath(organization)}/me/leave` && result.request().method() === 'POST');
    await button(dialog, 'Confirm leave').click();
    const result = await response;
    expect(result.status()).toBe(200);
    expect(result.request().postData()).toBeNull();
    await expect(page.getByText('You left the organization. Your personal work is unchanged.')).toBeVisible();
    await expect(current(page, organization)).toHaveCount(0);
    await expect(button(page, 'Sign out')).toBeVisible();
    return result.json();
  }

  try {
    step = 'disposable fixture setup';
    const [admin, scoped, peer, member, owner, legacy] = await Promise.all([
      login('admin@example.test'), login(scopedEmail), login('directory-peer@example.test'),
      login(memberEmail), login('directory-owner@example.test'), login('legacy-admin@example.test'),
    ]);
    const asAdmin = { token: admin.accessToken };
    const asScoped = { token: scoped.accessToken };
    const asOwner = { token: owner.accessToken };
    const asMember = { token: member.accessToken };
    const create = (name) => api('/admin/organizations', { ...asAdmin, method: 'POST', body: { name }, status: 201 });
    const alpha = await create('Synthetic roster Alpha');
    const beta = await create('Synthetic roster Beta');
    const admit = (org, account) => api(globalPath(org) + '/memberships', { ...asAdmin, method: 'POST', body: { userId: account.user.id }, status: 201 });
    const permission = (org, episode, value) => api(`${globalPath(org)}/memberships/${episode.id}/permission`, {
      ...asAdmin, method: 'PATCH', body: { permission: value },
    });
    const actorEpisode = await admit(alpha, scoped);
    const peerEpisode = await admit(alpha, peer);
    const memberEpisode = await admit(alpha, member);
    await admit(alpha, owner);
    await admit(beta, owner);
    await admit(beta, member);
    await permission(alpha, actorEpisode, 'ORG_ADMIN');
    await permission(alpha, peerEpisode, 'ORG_ADMIN');

    step = 'scoped directory via dashboard';
    const scopedPage = await loginPage(scopedEmail);
    await scopedPage.setViewportSize({ width: 390, height: 844 });
    await expect(current(scopedPage, alpha)).toBeVisible();
    await scopedPage.getByRole('link', { name: 'Members', exact: true }).click();
    await expect(memberRow(scopedPage, 'Directory Peer User')).toContainText('Organization Admin');
    expect(await scopedPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    step = 'scoped Org Admin target restrictions';
    for (const action of ['suspend', 'remove']) {
      await expect(button(scopedPage, `${action[0].toUpperCase() + action.slice(1)} Directory Peer User`)).toHaveCount(0);
      await api(`${rosterPath(alpha)}/${peerEpisode.id}/${action}`, { ...asScoped, method: 'POST', body: { reason: 'Synthetic refusal' }, status: 403 });
    }
    step = 'cross-organization route and API denial';
    let wrongScopeRequests = 0;
    scopedPage.on('request', (request) => { if (request.url() === backendUrl + rosterPath(beta)) wrongScopeRequests += 1; });
    await scopedPage.goto(origin + scopedPath(beta));
    step = 'cross-organization route restores only the authorized context';
    await expect(current(scopedPage, alpha)).toBeVisible();
    await expect(scopeDenial(scopedPage)).toBeVisible();
    expect(wrongScopeRequests).toBe(0);
    step = 'cross-organization API denies the scoped admin';
    await api(rosterPath(beta), { ...asScoped, status: 403 });
    step = 'navigate from mismatched context to the authorized directory';
    await scopedPage.getByRole('link', { name: 'Members', exact: true }).click();
    await expect(memberRow(scopedPage, 'Directory Member User')).toBeVisible();
    step = 'ordinary member route and API denial';
    const memberPage = await loginPage(memberEmail);
    await selector(memberPage).selectOption(alpha.id);
    await expect(current(memberPage, alpha)).toBeVisible();
    await expect(memberPage.getByRole('link', { name: 'Members', exact: true })).toHaveCount(0);
    await memberPage.goto(origin + scopedPath(alpha));
    await expect(current(memberPage, alpha)).toBeVisible();
    await expect(scopeDenial(memberPage)).toBeVisible();
    await api(rosterPath(alpha), { ...asMember, status: 403 });
    step = 'legacy ADMIN route and API denial';
    const legacyPage = await loginPage('legacy-admin@example.test');
    await legacyPage.goto(origin + scopedPath(alpha));
    await expect(scopeDenial(legacyPage)).toBeVisible();
    await legacyPage.goto(origin + globalPath(alpha) + '/members');
    await expect(legacyPage.getByText('You do not have access to this area.')).toBeVisible();
    await api(rosterPath(alpha), { token: legacy.accessToken, status: 403 });
    await legacyPage.context().close();

    step = 'global authority without membership and managing an Org Admin target';
    expect(await api('/organizations/memberships/me', asAdmin)).toEqual([]);
    await api(`${rosterPath(alpha)}/me/leave`, { ...asAdmin, method: 'POST', status: 403 });
    const globalPage = await loginPage('admin@example.test');
    await globalPage.goto(origin + globalPath(alpha));
    await globalPage.getByRole('link', { name: 'Members', exact: true }).click();
    await expect(memberRow(globalPage, 'Directory Peer User')).toBeVisible();
    await expect(button(globalPage, 'Leave organization')).toHaveCount(0);
    await confirm(globalPage, 'Suspend', 'Directory Peer User');
    await expect(memberRow(globalPage, 'Directory Peer User')).toContainText('Suspended');
    await confirm(globalPage, 'Remove', 'Directory Peer User');
    await expect(memberRow(globalPage, 'Directory Peer User')).toContainText('Removed');

    step = 'seed synthetic independent and organization-scoped relationships and grants';
    async function shared(organization) {
      const relationship = await api('/relationships', { ...asMember, method: 'POST', status: 201,
        body: { clientId: owner.user.id, ...(organization && { organizationId: organization.id }) } });
      await api(`/relationships/${relationship.id}`, { ...asOwner, method: 'PATCH', body: { status: 'ACTIVE' } });
      const diary = await api('/diaries', { ...asOwner, method: 'POST', status: 201,
        body: { entryType: 'FREE_JOURNAL', visibility: 'COUNSELOR', content: { text: 'Synthetic membership grant' }, recipientRelationshipIds: [relationship.id] } });
      const shares = `/diaries/${diary.id}/shares`;
      return { relationship, shares, before: await api(shares, asOwner), readPath: `/counselor/diaries/${diary.id}` };
    }
    const inAlpha = await shared(alpha);
    const inBeta = await shared(beta);
    const independent = await shared(null);
    for (const fixture of [inAlpha, inBeta, independent]) {
      expect(fixture.before.recipients.map(({ relationshipId }) => relationshipId)).toEqual([fixture.relationship.id]);
      await api(fixture.readPath, asMember);
    }
    await api(inAlpha.readPath, { ...asScoped, status: 404 });

    step = 'suspend, invalidate context, remove, and rejoin without restoring grants';
    await confirm(scopedPage, 'Suspend', 'Directory Member User');
    await expect(memberRow(scopedPage, 'Directory Member User')).toContainText('Suspended');
    await button(memberPage, 'Refresh organizations').click();
    await expect(memberPage.getByText('This organization is no longer available to you.')).toBeVisible();
    await expect(current(memberPage, alpha)).toHaveCount(0);
    const revoked = await api(inAlpha.shares, asOwner);
    expect(revoked.recipients).toEqual([]);
    expect(revoked.shareVersion).not.toBe(inAlpha.before.shareVersion);
    await confirm(scopedPage, 'Remove', 'Directory Member User');
    await expect(memberRow(scopedPage, 'Directory Member User')).toContainText('Removed');
    const replacement = await admit(alpha, member);
    expect(replacement.id).not.toBe(memberEpisode.id);
    expect(await api(inAlpha.shares, asOwner)).toEqual(revoked);
    await api(inAlpha.readPath, { ...asMember, status: 404 });
    for (const fixture of [inBeta, independent]) {
      expect(await api(fixture.shares, asOwner)).toEqual(fixture.before);
      await api(fixture.readPath, asMember);
    }

    step = 'ordinary self-leave revokes newly shared organization grants only';
    const secondAlpha = await shared(alpha);
    await memberPage.goto(origin + '/counselor/dashboard');
    await selector(memberPage).selectOption(alpha.id);
    await expect(current(memberPage, alpha)).toBeVisible();
    expect(await leave(memberPage, alpha)).toMatchObject({ id: replacement.id, status: 'LEFT' });
    await expect(selector(memberPage)).toHaveValue('personal');
    expect((await api(secondAlpha.shares, asOwner)).recipients).toEqual([]);
    await api(secondAlpha.readPath, { ...asMember, status: 404 });
    for (const fixture of [inBeta, independent]) expect(await api(fixture.shares, asOwner)).toEqual(fixture.before);

    step = 'discard a delayed roster after Org Admin permission is lost';
    let received;
    let finished;
    const responseReady = new Promise((done) => { received = done; });
    const responseFinished = new Promise((done) => { finished = done; });
    const gate = new Promise((done) => { releaseRoster = done; });
    await scopedPage.route(backendUrl + rosterPath(alpha), async (route) => {
      try {
        const response = await route.fetch();
        received(response.status());
        await gate;
        await route.fulfill({ response });
      } catch {
        received(null);
      } finally {
        finished();
      }
    }, { times: 1 });
    await button(scopedPage, 'Refresh members').click();
    expect(await responseReady).toBe(200);
    await permission(alpha, actorEpisode, 'MEMBER');
    await button(scopedPage, 'Refresh organizations').click();
    await expect(current(scopedPage, alpha)).toBeVisible();
    await expect(scopeDenial(scopedPage)).toBeVisible();
    releaseRoster();
    await responseFinished;
    await expect(scopedPage.getByRole('list', { name: 'Membership episodes' })).toHaveCount(0);
    await expect(scopedPage.getByRole('link', { name: 'Members', exact: true })).toHaveCount(0);

    step = 'Org Admin self-leave clears the active directory and context';
    await permission(alpha, actorEpisode, 'ORG_ADMIN');
    await button(scopedPage, 'Refresh organizations').click();
    await expect(scopedPage.getByRole('list', { name: 'Membership episodes' })).toBeVisible();
    expect(await leave(scopedPage, alpha)).toMatchObject({ id: actorEpisode.id, status: 'LEFT' });
    await expect(scopedPage.getByRole('list', { name: 'Membership episodes' })).toHaveCount(0);
    expect(await scopedPage.evaluate((key) => sessionStorage.getItem(key), `thought-diary.organization-preference:${scoped.user.id}`)).toBeNull();
    await api(rosterPath(alpha), { ...asScoped, status: 403 });
    console.log('PASS scoped and global rosters, role loss, confirmed lifecycle actions, context cleanup and grant isolation');
  } catch {
    console.error('Organization membership browser flow failed during ' + step + '.');
    throw new Error('Organization membership browser flow failed.');
  } finally {
    releaseRoster?.();
    await Promise.all(contexts.map((context) => context.close()));
  }
}

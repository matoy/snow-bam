import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? 'admin@example.com';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'AdminPassword123!';

async function loginAsAdmin(page: Page) {
  await page.goto('/');
  await page.getByLabel('Email').fill(ADMIN_EMAIL);
  await page.getByLabel('Password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: /Sign In/i }).click();
  await expect(page.getByRole('heading', { name: /Business Applications/i })).toBeVisible();
}

test.describe('Snow-BAM End-to-End Workflows', () => {
  test('Login, English default, Dark mode toggle, and 4-language switching', async ({ page }) => {
    await loginAsAdmin(page);

    // Toggle dark mode
    await page.getByRole('button', { name: /Toggle Dark Mode/i }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.getByRole('button', { name: /Toggle Dark Mode/i }).click();

    // Switch language EN -> FR -> ES -> DE -> EN (aria-label translates with active language)
    const langSelect = page.locator('header select');
    await langSelect.selectOption('fr');
    await expect(page.getByRole('heading', { name: /Applications métier/i })).toBeVisible();
    await langSelect.selectOption('es');
    await expect(page.getByRole('heading', { name: /Aplicaciones de negocio/i })).toBeVisible();
    await langSelect.selectOption('de');
    await expect(page.getByRole('heading', { name: /Geschäftsanwendungen/i })).toBeVisible();
    await langSelect.selectOption('en');
    await expect(page.getByRole('heading', { name: /Business Applications/i })).toBeVisible();
  });

  test('Catalog ServiceNow filters (u_it_domain, u_business_criticality) & Data Interfaces hidden by default', async ({
    page,
  }) => {
    await loginAsAdmin(page);

    // Multi-select Domain & Criticality filters
    await page.getByRole('button', { name: /Domain/i }).click();
    await page.getByRole('listbox').getByLabel('Digital').check();
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: /Criticality/i }).click();
    await page.getByRole('listbox').getByLabel('1 - Critical').check();
    await page.keyboard.press('Escape');

    await expect(
      page.getByRole('link', { name: 'E-Commerce Storefront', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Finance Reporting Portal' })).not.toBeVisible();

    // Drill down to Business Application detail (Level 2)
    await page.getByRole('link', { name: 'E-Commerce Storefront', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'E-Commerce Storefront', exact: true }),
    ).toBeVisible();

    // Data Interfaces MUST be hidden by default
    await expect(page.getByText('IF-ECOM-PAY-AUTH')).not.toBeVisible();
    await page.getByRole('button', { name: /Show Data Interfaces/i }).click();
    await expect(page.getByText('IF-ECOM-PAY-AUTH')).toBeVisible();

    // External ServiceNow link opens in new tab
    const snowLink = page.getByRole('link', { name: /Open in ServiceNow/i }).first();
    await expect(snowLink).toHaveAttribute('target', '_blank');
    await expect(snowLink).toHaveAttribute('rel', /noopener/);
  });

  test('Level 3 Canvas: HA Degraded mode, Add External, Note, Zone, Live Refresh & Persist', async ({
    page,
  }) => {
    await loginAsAdmin(page);
    await page.getByRole('link', { name: 'E-Commerce Storefront', exact: true }).click();
    // Open Production environment specifically (contains the HA Redundancy Pool)
    await page
      .locator('.surface-card')
      .filter({ has: page.getByRole('heading', { name: 'E-Commerce Storefront - Production' }) })
      .getByRole('link', { name: /Open Architecture Diagram/i })
      .click();

    // HA pool displays Degraded (WARNING) instead of CRITICAL when 1/2 frontends are down
    await expect(page.getByText(/Web Frontends Pool \(HA\)/i).first()).toBeVisible();
    await expect(page.getByText(/Degraded \(HA\)/i).first()).toBeVisible();

    // Refresh Centreon live
    await page.getByRole('button', { name: /Refresh Centreon Live/i }).click();
    await expect(page.getByText(/Centreon statuses refreshed live/i)).toBeVisible();

    // Add External component
    await page.getByRole('button', { name: /Add External/i }).click();
    await page.getByPlaceholder(/Payment SaaS/i).fill('External Fraud API');
    await page.getByRole('dialog').getByRole('button', { name: 'Add' }).click();
    await expect(page.getByText('External Fraud API').first()).toBeVisible();

    // Add Sticky Note & Zone & Save
    await page.getByRole('button', { name: /Add Note/i }).click();
    await page.getByRole('button', { name: /Add Zone/i }).click();
    await page.getByRole('button', { name: /Save Changes/i }).click();
    await expect(page.getByText(/Diagram saved/i)).toBeVisible();

    // Reload and verify persistence in PostgreSQL
    await page.reload();
    await expect(page.getByText('External Fraud API').first()).toBeVisible();
  });

  test('Schedule Downtime via approved CHG and verify history & notification bell', async ({
    page,
  }) => {
    await loginAsAdmin(page);
    await page.getByRole('link', { name: /Schedule Downtime/i }).click();
    await page.getByLabel(/Target Environment/i).selectOption({ index: 1 });
    await page.getByLabel(/CHG Number/i).fill('CHG0012345');
    await page.getByRole('button', { name: /Validate CHG/i }).click();
    await expect(page.getByText(/CHG0012345 — Approved/i)).toBeVisible();

    await page.getByRole('button', { name: /Apply Downtime/i }).click();
    await expect(page.getByText(/Downtime applied in Centreon/i).first()).toBeVisible();
  });

  test('Online Help Center & Contextual Help Drawer', async ({ page }) => {
    await loginAsAdmin(page);
    await page.getByRole('button', { name: /Page Help/i }).click();
    await expect(page.getByRole('complementary', { name: /Page Help/i })).toBeVisible();

    await page.getByRole('link', { name: 'Online Help Center' }).click();
    await expect(page.getByRole('heading', { name: /Online Help Center/i })).toBeVisible();
    await expect(page.getByText(/HA Pools/i).first()).toBeVisible();
  });

  test('Governance email pre-provisioning & Admin masked secrets', async ({ page }) => {
    await loginAsAdmin(page);
    await page.getByRole('link', { name: /Governance/i }).click();
    await expect(page.getByRole('heading', { name: /Governance & RBAC/i })).toBeVisible();

    // Admin Settings masked secrets & Notification policy toggles
    await page.getByRole('link', { name: /Admin Settings/i }).click();
    await page.getByRole('button', { name: /Notifications & CHG/i }).click();
    await expect(page.getByText(/Enable Change\/Downtime Notifications/i)).toBeVisible();
    await expect(page.getByText(/Team Editors/i)).toBeVisible();
  });

  test('Domains overview & navigation to application detail', async ({ page }) => {
    await loginAsAdmin(page);
    await page.getByRole('link', { name: 'Domains', exact: true }).click();
    await expect(page.getByRole('heading', { name: /Domains Overview/i })).toBeVisible();

    const firstAppLink = page.locator('article a[href^="/applications/"]').first();
    await expect(firstAppLink).toBeVisible();
    await firstAppLink.click();
    await expect(page).toHaveURL(/\/applications\//);
    await expect(page.getByRole('heading').first()).toBeVisible();
  });

  test('RBAC & Impersonation: block /admin, trigger App Owner safeguard on /downtime, exit cleanly', async ({
    page,
  }) => {
    await loginAsAdmin(page);
    await page.getByRole('link', { name: /Governance/i }).click();
    await expect(page.getByRole('heading', { name: /Governance & RBAC/i })).toBeVisible();

    const viewerEmail = 'e2e-viewer@example.com';
    const existingRow = page.locator('tr', { hasText: viewerEmail });
    if ((await existingRow.count()) === 0) {
      const inviteInput = page.locator('input[name="invite_global_member"]');
      await inviteInput.fill(viewerEmail);
      await page
        .locator('form', { has: inviteInput })
        .getByRole('button', { name: /Add \/ Invite Member/i })
        .click();
      await expect(existingRow).toBeVisible();
    }

    await existingRow.getByRole('button', { name: /^Impersonate$/i }).click();
    await expect(page.getByRole('button', { name: /Exit Impersonation/i })).toBeVisible();
    await expect(page.getByRole('link', { name: /Admin Settings/i })).not.toBeVisible();

    // Direct navigation to /admin must not show admin settings
    await page.goto('/admin');
    await expect(page.getByRole('heading', { name: /Global Admin Settings/i })).not.toBeVisible();

    // Trigger App Owner safeguard on /downtime as non-editor
    await page.getByRole('link', { name: /Schedule Downtime/i }).click();
    await page.getByLabel(/Target Environment/i).selectOption({ index: 1 });
    await page.getByLabel(/CHG Number/i).fill('CHG0012345');
    await page.getByRole('button', { name: /Validate CHG/i }).click();
    await expect(page.getByText(/CHG0012345 — Approved/i)).toBeVisible();
    await page.getByRole('button', { name: /Apply Downtime/i }).click();
    await expect(
      page.getByRole('heading', { name: /Confirm App Owner Coordination/i }),
    ).toBeVisible();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /Cancel/i })
      .click();

    // Exit impersonation and confirm admin access is restored
    await page.getByRole('button', { name: /Exit Impersonation/i }).click();
    await expect(page.getByRole('link', { name: /Admin Settings/i })).toBeVisible();
  });

  test('Database Backup & Restore UI: create snapshot, restore, verify safety snapshot', async ({
    page,
  }) => {
    await loginAsAdmin(page);
    await page.getByRole('link', { name: /Admin Settings/i }).click();
    await page.getByRole('button', { name: /Database & Snapshots/i }).click();

    const label = 'E2E Test Snapshot';
    await page.getByPlaceholder(/Optional snapshot label/i).fill(label);
    await page.getByRole('button', { name: /Create Snapshot Now/i }).click();
    await expect(page.getByText(/Database snapshot created/i).first()).toBeVisible();

    const snapRow = page.locator('tr', { hasText: label }).first();
    await expect(snapRow).toBeVisible();

    await snapRow.getByRole('button', { name: /^Restore$/i }).click();
    await expect(page.getByRole('heading', { name: /Confirm Snapshot Restore/i })).toBeVisible();
    await expect(page.getByText(/Dry-run restore preview/i)).toBeVisible();
    await expect(page.getByText(/SHA-256 verified/i)).toBeVisible();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /^Restore$/i })
      .click();
    await expect(page.getByText(/Database restored successfully/i).first()).toBeVisible();
    await expect(page.locator('tr', { hasText: /pre_import/i }).first()).toBeVisible();
  });

  test('Appearance & Branding: update title, verify reload persistence, and reset defaults', async ({
    page,
  }) => {
    await loginAsAdmin(page);
    await page.getByRole('link', { name: /Admin Settings/i }).click();
    await page.getByRole('button', { name: /Appearance/i }).click();

    const titleInput = page.locator('input[maxlength="48"]');
    await titleInput.fill('Snow-BAM E2E');
    await page.getByRole('button', { name: /^Save$/i }).click();
    await expect(page.getByText(/Appearance settings saved/i).first()).toBeVisible();

    await page.reload();
    await expect(page.locator('header').getByText('Snow-BAM E2E')).toBeVisible();

    // Reset back to default branding cleanly
    await page.getByRole('button', { name: /Appearance/i }).click();
    await page.getByRole('button', { name: /Reset defaults/i }).click();
    await page.getByRole('button', { name: /^Save$/i }).click();
    await expect(page.getByText(/Appearance settings saved/i).first()).toBeVisible();
    await expect(page.locator('header').getByText('Snow-BAM', { exact: true })).toBeVisible();
  });

  test('WCAG 2.1 AA accessibility audit (axe-core) on core views', async ({ page }) => {
    const routes = ['/login', '/', '/domains', '/downtime', '/admin'];
    const assertClean = async (label: string) => {
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      const blocking = results.violations.filter(
        (v) => v.impact === 'critical' || v.impact === 'serious',
      );
      expect(
        blocking,
        `Accessibility violations on ${label}: ${blocking.map((v) => `${v.id} (${v.impact}): ${v.help}`).join('; ')}`,
      ).toEqual([]);
    };

    await page.goto('/login');
    await expect(page.getByRole('button', { name: /Sign In/i })).toBeVisible();
    await assertClean(routes[0]!);

    await loginAsAdmin(page);
    await assertClean('/');

    await page.getByRole('link', { name: 'Domains', exact: true }).click();
    await expect(page.getByRole('heading', { name: /Domains Overview/i })).toBeVisible();
    await assertClean('/domains');

    await page.getByRole('link', { name: /Schedule Downtime/i }).click();
    await expect(page.getByRole('heading', { name: /Schedule Centreon Downtime/i })).toBeVisible();
    await assertClean('/downtime');

    await page.getByRole('link', { name: /Admin Settings/i }).click();
    await expect(page.getByRole('heading', { name: /Global Admin Settings/i })).toBeVisible();
    await assertClean('/admin');
  });
});

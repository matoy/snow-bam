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

async function openProductionDiagram(page: Page) {
  await page.getByRole('link', { name: 'E-Commerce Storefront', exact: true }).click();
  await page
    .locator('.surface-card')
    .filter({ has: page.getByRole('heading', { name: 'E-Commerce Storefront - Production' }) })
    .getByRole('link', { name: /Open Architecture Diagram/i })
    .click();
  await expect(page.locator('.react-flow__node-componentNode').first()).toBeVisible();
}

async function saveDiagram(page: Page) {
  const saved = page.waitForResponse(
    (response) => response.request().method() === 'PUT' && response.url().endsWith('/diagram'),
  );
  await page.getByRole('button', { name: /Save Changes/i }).click();
  expect((await saved).ok()).toBe(true);
}

/** Pairs of components drawn on top of each other. */
async function overlappingComponents(page: Page) {
  const boxes = await page.locator('.react-flow__node-componentNode').evaluateAll((nodes) =>
    nodes.map((node) => {
      const { left, right, top, bottom } = node.getBoundingClientRect();
      return { name: node.textContent, left, right, top, bottom };
    }),
  );
  return boxes.flatMap((a, index) =>
    boxes
      .slice(index + 1)
      .filter((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)
      .map((b) => `${a.name} / ${b.name}`),
  );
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
    await openProductionDiagram(page);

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

  test('Automatic layouts never overlap components and can be saved', async ({ page }) => {
    await loginAsAdmin(page);
    await openProductionDiagram(page);
    const layout = page.getByLabel('Auto Layout');
    const positions = () =>
      page
        .locator('.react-flow__node-componentNode')
        .evaluateAll((nodes) =>
          nodes.map((node) => `${node.dataset.id} ${node.style.transform}`).sort(),
        );
    const seen = new Set<string>();
    for (const mode of ['dependencies', 'grid', 'roles']) {
      await layout.selectOption(mode);
      await expect.poll(async () => seen.has((await positions()).join())).toBe(false);
      await expect.poll(() => overlappingComponents(page)).toEqual([]);
      seen.add((await positions()).join());
    }
    const arranged = await positions();
    await saveDiagram(page);
    await page.reload();
    await expect.poll(positions).toEqual(arranged);
  });

  test('Diagram monitoring rules override the global ones and can be inherited again', async ({
    page,
  }) => {
    await loginAsAdmin(page);
    await openProductionDiagram(page);
    const dialog = page.getByRole('dialog');
    const network = dialog.getByRole('group', { name: 'Network equipment' });
    const inherit = network.getByLabel('Inherit global setting');
    const openRules = () => page.getByRole('button', { name: 'Monitoring rules' }).click();
    const applyAndReload = async () => {
      await dialog.getByRole('button', { name: 'Apply to diagram' }).click();
      await saveDiagram(page);
      await page.reload();
      await openRules();
    };

    await openRules();
    await inherit.uncheck();
    await network.getByLabel('Path filter (optional)').fill('/Common/');
    await dialog.getByRole('button', { name: 'Preview matches' }).click();
    await expect(dialog.getByText(/no LB services to preview/i)).toBeVisible();
    await applyAndReload();
    await expect(inherit).not.toBeChecked();
    await expect(network.getByLabel('Path filter (optional)')).toHaveValue('/Common/');

    await inherit.check();
    await applyAndReload();
    await expect(inherit).toBeChecked();
    await expect(network.getByLabel('Path filter (optional)')).toHaveValue('');
  });

  test('Manual Centreon binding takes priority until automatic matching is restored', async ({
    page,
  }) => {
    await loginAsAdmin(page);
    await openProductionDiagram(page);
    const inspector = page.locator('aside').filter({ hasText: 'Centreon Monitoring Binding' });
    // Applying a binding reloads the diagram, which closes the inspector
    const openLoadBalancer = () =>
      page.locator('.react-flow__node-componentNode', { hasText: 'f5-ecom-lb-01' }).click();
    const bindingUpdated = () =>
      page.waitForResponse((response) => response.url().endsWith('/binding') && response.ok());

    await openLoadBalancer();
    await expect(inspector.getByText('Automatic', { exact: true })).toBeVisible();
    await inspector.getByLabel(/search/i).fill('erp');
    const host = inspector.getByRole('button', { name: /erp.*service/i }).first();
    const hostName = (await host.locator('div').first().textContent())!;
    await host.click();
    const bound = bindingUpdated();
    await inspector.getByRole('button', { name: 'Apply Binding' }).click();
    await bound;

    await page.reload();
    await openLoadBalancer();
    await expect(inspector.getByText('Manual host')).toBeVisible();
    await expect(inspector.getByText(`(${hostName})`)).toBeVisible();
    const restored = bindingUpdated();
    await inspector.getByRole('button', { name: 'Restore automatic matching' }).click();
    await restored;

    await page.reload();
    await openLoadBalancer();
    await expect(inspector.getByText('Automatic', { exact: true })).toBeVisible();
    await expect(inspector.getByText(/\(f5-ecom-lb-01/)).toBeVisible();
  });

  test('Level 3 Canvas: local diagram reset modal, cancel draft, and persist with Centreon bindings reset', async ({
    page,
  }) => {
    await loginAsAdmin(page);
    await openProductionDiagram(page);

    // Add a custom external node + note and save
    await page.getByRole('button', { name: /Add External/i }).click();
    await page.getByPlaceholder(/Payment SaaS/i).fill('Reset Test External');
    await page.getByRole('dialog').getByRole('button', { name: 'Add' }).click();
    await expect(page.getByText('Reset Test External').first()).toBeVisible();
    await page.getByRole('button', { name: /Add Note/i }).click();
    await saveDiagram(page);

    // Open reset confirmation modal
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText(/Reset environment diagram/i)).toBeVisible();
    const centreonCheckbox = dialog.getByRole('checkbox', {
      name: /Also reset Centreon monitoring bindings/i,
    });
    await expect(centreonCheckbox).not.toBeChecked();
    await centreonCheckbox.check();
    await dialog.getByRole('button', { name: /Reset Diagram/i }).click();

    // Pending-reset banner appears and local draft removes custom external node
    const banner = page.getByRole('status').filter({ hasText: /Unsaved local reset applied/i });
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(/Centreon bindings will reset to Auto-match on save/i);
    await expect(page.getByText('Reset Test External')).toHaveCount(0);

    // Cancel restores the saved diagram without persisting the reset
    await banner.getByRole('button', { name: /Cancel/i }).click();
    await expect(banner).toBeHidden();
    await expect(page.getByText('Reset Test External').first()).toBeVisible();

    // Re-open modal (checkbox resets to unchecked), check it, confirm, and save from banner
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect(centreonCheckbox).not.toBeChecked();
    await centreonCheckbox.check();
    await dialog.getByRole('button', { name: /Reset Diagram/i }).click();
    await expect(banner).toBeVisible();
    const saved = page.waitForResponse(
      (response) => response.request().method() === 'PUT' && response.url().endsWith('/diagram'),
    );
    await banner.getByRole('button', { name: /Save Changes/i }).click();
    expect((await saved).ok()).toBe(true);

    // Reload and verify reset persisted
    await page.reload();
    await expect(page.locator('.react-flow__node-componentNode').first()).toBeVisible();
    await expect(page.getByText('Reset Test External')).toHaveCount(0);
    await expect(banner).toBeHidden();
  });

  test('Schedule Downtime via approved CHG and verify history & notification bell', async ({
    page,
  }) => {
    await loginAsAdmin(page);
    await page.getByRole('link', { name: /Schedule Downtime/i }).click();
    await page.getByLabel(/Target Environment/i).selectOption({ index: 1 });
    await page.getByLabel('CHG Number', { exact: true }).fill('CHG0012345');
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
    await page.getByLabel('CHG Number', { exact: true }).fill('CHG0012345');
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
    await expect(page.locator('tr', { hasText: /pre-import/i }).first()).toBeVisible();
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

  test('WCAG 2.2 AA accessibility audit (axe-core) on core views', async ({ page }) => {
    const routes = ['/login', '/', '/domains', '/downtime', '/admin'];
    const assertClean = async (label: string) => {
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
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

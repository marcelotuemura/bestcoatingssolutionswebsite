import { test, expect } from '@playwright/test';

test.describe('Phase 1 shell', () => {
  test('serves Spanish initial HTML with lang="es"', async ({ request }) => {
    const response = await request.get('/es');
    expect(response.ok()).toBeTruthy();
    const html = await response.text();
    expect(html).toMatch(/<html[^>]*\slang=["']es["']/i);
  });

  test('mobile nav unmounts when closed and traps focus when open', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/en');

    const openButton = page.getByRole('button', { name: 'Open menu' });
    await openButton.click();
    const dialog = page.getByRole('dialog', { name: 'Mobile' });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(openButton).toBeFocused();
  });
});

test.describe('Phase 2 homepage redesign', () => {
  test('renders the English homepage with one H1 and every section', async ({
    page,
  }) => {
    await page.goto('/en');
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: /Gelcoat, fiberglass and paint work for boats/i,
      }),
    ).toBeVisible();
    for (const id of [
      'home-hero',
      'home-intro',
      'home-estimate-band',
      'home-services',
      'home-repair-story',
      'home-finished',
      'home-boats',
      'home-aviation',
      'home-area',
    ]) {
      await expect(page.getByTestId(id)).toBeVisible();
    }
    for (const name of [
      'Repairs that match the finish around them',
      'Free estimates in the Fort Lauderdale area',
      'Marine services',
      'A bowrider, from damage to delivery',
      'Boats we work on',
      'Cosmetic refinishing for aircraft',
      'Where we work',
    ]) {
      await expect(page.getByRole('heading', { name, level: 2 })).toBeVisible();
    }
    await expect(
      page.getByTestId('home-services').getByRole('listitem'),
    ).toHaveCount(6);
    for (const n of ['01', '02', '03', '04']) {
      await expect(page.getByTestId(`story-step-${n}`)).toBeVisible();
    }
  });

  test('HCB Yachts photos stay in supporting slots and are always credited', async ({
    page,
  }) => {
    await page.goto('/en');
    // Lead slots use BCS photos only.
    for (const id of [
      'home-hero',
      'home-intro',
      'home-estimate-band',
      'home-repair-story',
      'home-finished',
    ]) {
      const srcs = await page
        .getByTestId(id)
        .locator('img')
        .evaluateAll((imgs) =>
          imgs.map((i) => (i as HTMLImageElement).getAttribute('src') ?? ''),
        );
      expect(srcs.length).toBeGreaterThan(0);
      for (const src of srcs) expect(src).not.toContain('/hcb-');
    }
    // Every HCB photo in "Boats we work on" carries its credit.
    const boats = page.getByTestId('home-boats');
    await expect(boats.locator('[data-photo-owner="hcb"]')).toHaveCount(3);
    await expect(boats.getByText('Photo courtesy of HCB Yachts')).toHaveCount(
      3,
    );
    // The services background is credited too.
    await expect(
      page
        .getByTestId('home-services')
        .getByText('Background photo courtesy of HCB Yachts'),
    ).toBeVisible();
  });

  test('renders Spanish homepage content', async ({ page }) => {
    await page.goto('/es');
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: /Gelcoat, fibra de vidrio y pintura/i,
      }),
    ).toBeVisible();
    for (const name of [
      'Servicios marinos',
      'Una bowrider, del daño a la entrega',
      'Dónde trabajamos',
    ]) {
      await expect(page.getByRole('heading', { name, level: 2 })).toBeVisible();
    }
    await expect(
      page.getByTestId('home-boats').getByText('Foto cortesía de HCB Yachts'),
    ).toHaveCount(3);
  });

  test('primary CTAs reach estimate and projects routes', async ({ page }) => {
    await page.goto('/en');
    await page
      .getByRole('banner')
      .getByRole('link', { name: 'Request an Estimate' })
      .click();
    await expect(page).toHaveURL(/\/en\/estimate-request/);

    await page.goto('/en');
    await page
      .getByTestId('home-hero')
      .getByRole('link', { name: 'Request an estimate' })
      .click();
    await expect(page).toHaveURL(/\/en\/estimate-request/);

    await page.goto('/en');
    await page
      .getByTestId('home-intro')
      .getByRole('link', { name: 'See our work' })
      .click();
    await expect(page).toHaveURL(/\/en\/projects/);
  });

  test('mobile homepage remains usable', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/en');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(
      page.getByTestId('home-hero').getByRole('link', {
        name: 'Request an estimate',
      }),
    ).toBeVisible();
    await expect(page.locator('#aviation')).toBeAttached();
  });

  test('initial HTML includes hero content (server-rendered)', async ({
    request,
  }) => {
    const html = await (await request.get('/en')).text();
    expect(html).toContain('Gelcoat, fiberglass and paint work for boats');
    expect(html).toContain('Photo courtesy of HCB Yachts');
    expect(html).toMatch(/<h1[\s>]/i);
  });

  test('homepage internal links are intact', async ({ page }) => {
    await page.goto('/en');
    const hrefs = await page
      .locator('#main-content a[href^="/en"]')
      .evaluateAll((anchors) =>
        anchors.map((anchor) =>
          (anchor as HTMLAnchorElement).getAttribute('href'),
        ),
      );
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of new Set(hrefs)) {
      expect(href).toMatch(/^\/en(\/|$)/);
      const res = await page.request.get(href!);
      expect(res.status(), `broken link ${href}`).toBeLessThan(400);
    }
  });
});

test.describe('Before & after route', () => {
  test('before/after slider semantics stay aligned for keyboard users', async ({
    page,
  }) => {
    await page.goto('/en/before-after');
    const section = page.locator('#before-after');
    const slider = section.getByRole('slider', {
      name: /Before and after comparison/i,
    });
    const frame = section.locator('[data-comparison-value]');
    const handle = section.locator('[data-comparison-handle]');
    const afterLayer = section.locator('[data-layer="after"]');

    await expect(slider).toHaveValue('50');
    await expect(slider).toHaveAttribute(
      'aria-valuetext',
      'Before 50%, After 50%',
    );
    await expect(frame).toHaveAttribute('data-before-percent', '50');
    await expect(frame).toHaveAttribute('data-after-percent', '50');
    await expect(handle).toHaveCSS('left', /.*/);
    await expect(afterLayer).toHaveAttribute(
      'data-after-clip',
      'inset(0 50% 0 0)',
    );

    const leftAt50 = await handle.evaluate(
      (el) => (el as HTMLElement).style.left,
    );
    expect(leftAt50).toBe('50%');

    await slider.focus();
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveValue('51');
    await expect(slider).toHaveAttribute(
      'aria-valuetext',
      'Before 49%, After 51%',
    );
    await expect(handle).toHaveAttribute('style', /left:\s*51%/);
    await expect(afterLayer).toHaveAttribute(
      'data-after-clip',
      'inset(0 49% 0 0)',
    );

    await page.keyboard.press('ArrowLeft');
    await expect(slider).toHaveValue('50');
    await expect(slider).toHaveAttribute(
      'aria-valuetext',
      'Before 50%, After 50%',
    );

    await page.keyboard.press('Home');
    await expect(slider).toHaveValue('0');
    await expect(slider).toHaveAttribute(
      'aria-valuetext',
      'Before 100%, After 0%',
    );
    await expect(handle).toHaveAttribute('style', /left:\s*0%/);
    await expect(afterLayer).toHaveAttribute(
      'data-after-clip',
      'inset(0 100% 0 0)',
    );

    await page.keyboard.press('End');
    await expect(slider).toHaveValue('100');
    await expect(slider).toHaveAttribute(
      'aria-valuetext',
      'Before 0%, After 100%',
    );
    await expect(handle).toHaveAttribute('style', /left:\s*100%/);
    await expect(afterLayer).toHaveAttribute(
      'data-after-clip',
      'inset(0 0% 0 0)',
    );

    await expect(section.getByText(/Placeholder Image/i)).toBeVisible();
  });

  test('Spanish before/after aria-valuetext is localized', async ({ page }) => {
    await page.goto('/es/before-after');
    const slider = page.locator('#before-after').getByRole('slider', {
      name: /Comparación antes y después/i,
    });
    await expect(slider).toHaveValue('50');
    await expect(slider).toHaveAttribute(
      'aria-valuetext',
      'Antes 50%, Después 50%',
    );

    await slider.focus();
    await page.keyboard.press('End');
    await expect(slider).toHaveAttribute(
      'aria-valuetext',
      'Antes 0%, Después 100%',
    );
  });
});

test('header: red crew button fits every screen and opens the staff login', async ({
  page,
}) => {
  const shots = process.env.HEADER_SHOTS_DIR;
  // The About page has the longer blue button.
  for (const locale of ['en', 'es', 'en/about', 'es/about']) {
    await page.goto(`/${locale}`);
    for (const width of [320, 375, 640, 768, 1024, 1280, 1440, 1536]) {
      await page.setViewportSize({ width, height: 700 });
      const crew = page.getByTestId('header-crew-access');
      await expect(crew).toBeVisible();
      const fit = await page.getByTestId('site-header').evaluate((header) => {
        const boxes = [...header.querySelectorAll('a, button')]
          .map((el) => el.getBoundingClientRect())
          .filter((box) => box.width > 0);
        return {
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          // Leave room for a 15px scrollbar.
          outside: boxes.filter((box) => box.right > window.innerWidth - 15)
            .length,
          wrapped: boxes.filter((box) => box.height > 48).length,
          overlapping: boxes.filter(
            (box, i) => i > 0 && box.left < boxes[i - 1]!.right - 1,
          ).length,
        };
      });
      expect.soft(fit, `${locale} at ${width}px`).toEqual({
        overflow: 0,
        outside: 0,
        wrapped: 0,
        overlapping: 0,
      });
      if (shots) {
        await page.screenshot({
          path: `${shots}/h-${locale.replace('/', '-')}-${width}.png`,
          clip: { x: 0, y: 0, width, height: 120 },
        });
      }
    }
  }
  await page.goto('/en');
  await page.getByRole('link', { name: 'Crew Access' }).click();
  await expect(page).toHaveURL(/\/media\/login/);
  await expect(page.getByTestId('media-login-form')).toBeVisible();
});

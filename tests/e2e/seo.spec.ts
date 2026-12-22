import { expect, test } from '@playwright/test';

/** Crawls every sitemap URL and checks what search engines read from it. */
test('every sitemap page is indexable with clean, unique metadata', async ({
  request,
}) => {
  test.setTimeout(120_000);
  const xml = await (await request.get('/sitemap.xml')).text();
  const paths = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map(
    (m) => new URL(m[1]!).pathname,
  );
  expect(paths.length).toBeGreaterThan(50);

  const titles = new Set<string>();
  const descriptions = new Set<string>();
  const decode = (s: string) =>
    s.replace(/&amp;/g, '&').replace(/&#x27;/g, "'");

  for (const path of paths) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(200);
    const html = await response.text();
    const title = decode(/<title>(.*?)<\/title>/.exec(html)?.[1] ?? '');
    const description = decode(
      /<meta name="description" content="(.*?)"/.exec(html)?.[1] ?? '',
    );
    const canonical = /<link rel="canonical" href="(.*?)"/.exec(html)?.[1];

    expect(title.length, `${path} title: ${title}`).toBeGreaterThan(20);
    expect(title.length, `${path} title: ${title}`).toBeLessThanOrEqual(65);
    expect(title, path).not.toMatch(/(Best Coatings Solutions|BCS).*\| BCS$/);
    expect(
      description.length,
      `${path} description: ${description}`,
    ).toBeGreaterThanOrEqual(95);
    expect(
      description.length,
      `${path} description: ${description}`,
    ).toBeLessThanOrEqual(160);
    expect(titles.has(title), `${path} repeats title ${title}`).toBe(false);
    expect(descriptions.has(description), `${path} repeats description`).toBe(
      false,
    );
    titles.add(title);
    descriptions.add(description);

    expect(new URL(canonical ?? '').pathname, path).toBe(path);
    expect(html, path).not.toMatch(/<meta name="robots" content="noindex/);
    expect(html.match(/<h1[\s>]/g)?.length, path).toBe(1);
    for (const block of html.matchAll(
      /<script type="application\/ld\+json">(.*?)<\/script>/gs,
    )) {
      expect(() => JSON.parse(block[1]!), path).not.toThrow();
    }
  }
});

test('robots.txt, llms.txt and icons are served', async ({ request }) => {
  const robots = await (await request.get('/robots.txt')).text();
  expect(robots).toMatch(/User-Agent: OAI-SearchBot/i);
  expect(robots.match(/Disallow: \/media/g)).toHaveLength(2);
  expect(robots.match(/Disallow: \/c\//g)).toHaveLength(2);

  const llms = await request.get('/llms.txt');
  expect(llms.status()).toBe(200);
  expect(llms.headers()['content-type']).toContain('text/plain');

  for (const icon of ['/favicon.ico', '/icon.png', '/apple-icon.png']) {
    expect((await request.get(icon)).status(), icon).toBe(200);
  }
});

test('unknown pages return a real 404 that stays out of search', async ({
  request,
}) => {
  for (const path of ['/en/nope', '/es/nope', '/en/services/nope']) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(404);
    expect(await response.text(), path).toMatch(
      /<meta name="robots" content="noindex/,
    );
  }
});

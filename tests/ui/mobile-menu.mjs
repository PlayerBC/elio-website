import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require(join(process.env.PLAYWRIGHT_PACKAGE_ROOT || resolve('node_modules'), 'playwright'));
const root = resolve(import.meta.dirname, '../../dist');
const origin = 'https://navigation.test';
const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH, headless: true });

try {
  for (const name of ['index', 'story']) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(4500);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // Load the real HTML and styles. Test navigation independently of analytics and the catalog.
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      const path = resolve(root, '.' + url.pathname);
      if (url.origin !== origin || !path.startsWith(root + sep)) return route.abort();
      if (url.pathname === '/order.html') return route.fulfill({ contentType: 'text/html', body: 'Shop' });
      if (url.pathname.endsWith('.js') && url.pathname !== '/assets/site-navigation.js')
        return route.fulfill({ contentType: 'text/javascript', body: '' });
      return route.fulfill({ path }).catch(() => route.abort());
    });
    await page.goto(origin + '/' + name + '.html');
    const toggle = page.locator('.menu-toggle');
    const links = page.locator('#mobile-nav');
    const order = links.locator('.mobile-order');
    const headerBottom = () => page.locator('.site-header').evaluate(el => el.getBoundingClientRect().bottom);
    const bottom = await headerBottom();
    await toggle.tap();
    await links.waitFor();
    assert.equal(await headerBottom(), bottom);
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(await order.getAttribute('href'), 'order.html');
    assert(await order.locator('img').evaluate(el => el.naturalWidth > 0));
    assert(await links.evaluate(el => !el.inert && el.getBoundingClientRect().bottom <= innerHeight && el.scrollWidth <= el.clientWidth));
    await page.keyboard.press('Escape');
    await links.waitFor({ state: 'hidden' });
    assert(await toggle.evaluate(el => document.activeElement === el));
    await page.keyboard.press('Enter');
    assert(await links.evaluate(el => el.querySelector('a') === document.activeElement));
    await page.locator('.header-actions .account-link').focus();
    await links.waitFor({ state: 'hidden' });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await toggle.tap();
    assert.equal(await links.evaluate(el => el.getAnimations().length), 0);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.waitForFunction(() => document.querySelector('#mobile-nav').hidden);
    assert(await page.locator('.desktop-nav .header-order').isVisible());
    await page.setViewportSize({ width: 568, height: 320 });
    await toggle.tap();
    await order.tap();
    await page.waitForURL(origin + '/order.html');
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log('PASS header dropdown on Home and Story, keyboard, mobile rotation, reduced motion and shop links');
} finally { await browser.close(); }

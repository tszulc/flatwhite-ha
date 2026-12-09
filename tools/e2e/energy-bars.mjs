import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { serve } from './server.mjs';

const output = 'artifacts/e2e/energy-bars';
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true });
const server = await serve();
const failures = [];
try {
  for (const width of [944, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 1100 }, timezoneId: 'Europe/Dublin', locale: 'en-IE' });
    await page.goto(`${server.url}/?nolens`);
    await page.waitForFunction(() => customElements.get('flatwhite-energy-card'));
    for (const bands of [false, true]) {
      await page.evaluate(bands => {
        document.body.replaceChildren();
        document.body.style.cssText = 'margin:16px;background:#456581';
        const card = document.createElement('flatwhite-energy-card');
        card.setAttribute('appearance', 'dark');
        card.setConfig({ statistic: 'sensor.devices', ...(bands ? {} : {statistics: ['sensor.devices', 'sensor.pond']}), bands });
        document.body.append(card);
        const today = new Date(); today.setHours(0, 0, 0, 0);
        const hourly = [0.6, 0.015, 0, 0.35, 0.56, 0.16, 0.01].flatMap((total, i) => [6, 12, 18].map(hour => {
          const day = new Date(today); day.setDate(day.getDate() - 6 + i); day.setHours(hour);
          return { start: +day, change: total / 3 };
        }));
        card.hass = { states: { 'sensor.devices': { attributes: { friendly_name: 'Living Room Entertainment Centre Television Total Energy' } } }, locale: { language: 'en-IE' }, callService: async () => {}, callWS: async request => ({
          'sensor.devices': hourly.filter(p => p.start >= Date.parse(request.start_time) && p.start < Date.parse(request.end_time)),
          'sensor.pond': hourly.filter(p => p.start >= Date.parse(request.start_time) && p.start < Date.parse(request.end_time)).map(p => ({...p, change: p.change / 2})),
        }) };
      }, bands);
      const card = page.locator('flatwhite-energy-card');
      const geometry = () => card.evaluate(card => {
        const root = card.shadowRoot, chart = root.querySelector(root.querySelector('.energy').dataset.view === 'day' ? '.hour-bars' : '.plot');
        const rect = chart.getBoundingClientRect();
        return [card.getBoundingClientRect().height, rect.top, rect.height];
      });
      for (const view of ['Week', 'Month']) {
        await card.getByRole('button', { name: view, exact: true }).click();
        await page.waitForFunction(() => {
          const root = document.querySelector('flatwhite-energy-card').shadowRoot;
          return root.querySelector('.range-day') && !root.querySelector('.energy').hasAttribute('data-loading');
        });
        const check = async selected => {
          const issues = await card.evaluate((card, selected) => {
            const root = card.shadowRoot, issues = [];
            for (const bar of root.querySelectorAll('.range-day:not(.empty-slot)')) {
              const stack = bar.querySelector('.stack'), rect = stack.getBoundingClientRect();
              const fills = [...stack.children].reduce((sum, seg) => sum + seg.getBoundingClientRect().height, 0);
              if (fills && Math.abs(fills - rect.height) > 1) issues.push('bar fill does not reach its border');
              const outlined = getComputedStyle(stack).boxShadow !== 'none';
              if (outlined !== bar.classList.contains('selected')) issues.push('unselected peak remains outlined');
              if (root.querySelector('.device-legend:not([hidden])')) {
                const segments = [...stack.children];
                if (segments.length !== 2 || fills && Math.abs(segments[0].getBoundingClientRect().height / rect.height - 2 / 3) > .02) issues.push('device proportions');
                if (fills && !bar.getAttribute('aria-label').includes('\nsensor.pond:')) issues.push('device details missing');
              }
            }
            if (root.querySelectorAll('.range-day.selected').length !== Number(selected)) issues.push('selection count');
            const bars = [...root.querySelectorAll('.range-day:not(.empty-slot)')];
            const totals = bars.map(bar => Number(bar.getAttribute('aria-label').match(/ · ([\d,.]+) Wh/)[1].replaceAll(',', '')));
            const peak = root.querySelector('.peak-day .stack').getBoundingClientRect();
            const average = totals.reduce((a, b) => a + b, 0) / totals.length;
            const expectedHeight = peak.height * average / Math.max(...totals);
            if (Math.abs(peak.bottom - root.querySelector('.avg').getBoundingClientRect().top - expectedHeight) > 2) issues.push('average line uses a different scale');
            return issues;
          }, selected);
          failures.push(...issues.map(issue => `${width}px ${view} bands=${bands}: ${issue}`));
        };
        await check(false);
        const before = await geometry();
        await card.locator('.range-day:not(.peak-day):not(.empty-slot)').first().click();
        await check(true);
        assert.deepEqual(await geometry(), before, `${width}px ${view}: selecting a bar must not move or resize the chart`);
        if (!bands) await card.screenshot({ path: `${output}/${width}-${view.toLowerCase()}.png`, animations: 'disabled' });
        await card.locator('.readout').click();
        assert.deepEqual(await geometry(), before, `${width}px ${view}: clearing selection must not resize the chart`);
      }
      await card.getByRole('button', { name: 'Day', exact: true }).click();
      const before = await geometry();
      for (const hour of [6, 0]) {
        await card.locator('.hour').nth(hour).click();
        assert.deepEqual(await geometry(), before, `${width}px Day: changing detail length must not resize the chart`);
      }
      await card.locator('.readout').click();
      assert.deepEqual(await geometry(), before, `${width}px Day: clearing selection must not resize the chart`);
    }
    await Promise.all([
      page.waitForURL(`${server.url}/energy/electricity`),
      page.locator('flatwhite-energy-card').getByRole('button', { name: 'Open electricity page', exact: true }).click(),
    ]);
    await page.close();
  }
  assert.deepEqual([...new Set(failures)], [], 'Range fills and outlines match the selected bars');
  console.log('Energy bar geometry, selection, and electricity page navigation pass at 944px and 320px, with and without rate bands.');
} finally {
  await browser.close(); await server.close();
}

const { createHash } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { chromium } = require('playwright');

const timeout = 25_000;
const keyword = String.raw`\b(?:tenders?|procurement|consultanc(?:y|ies)|consultants?|bid(?:ding|s)?|rfp|rfq|eoi|tor|terms[ -]+of[ -]+reference|requests?[ -]+for[ -]+(?:proposals?|quotations?)|expressions?[ -]+of[ -]+interest)\b|দরপত্র|প্রস্তাব আহ্বান|পরামর্শক`;

function webUrl(value, base) {
  if (!value || typeof value !== 'string' || value.trim().startsWith('#')) return '';
  try {
    const url = new URL(value.trim(), base);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}

async function loadSources(file = process.env.SOURCES_FILE || require.resolve('./sources.json')) {
  const entries = JSON.parse(await readFile(file, 'utf8'));
  if (!Array.isArray(entries)) throw new Error('sources.json must contain a JSON array');
  const sources = new Map();
  for (const entry of entries) {
    const source = typeof entry === 'string' ? { url: entry } : entry;
    const url = webUrl(source?.url);
    if (!url) throw new Error('Each source needs a valid HTTP or HTTPS URL');
    const host = new URL(url).hostname.replace(/^www\./, '');
    const suffix = createHash('sha256').update(url).digest('hex').slice(0, 8);
    const id = source.id || `${host}-${suffix}`;
    if (!/^[a-z0-9.-]+$/i.test(id) || id === 'all' || sources.has(id)) {
      throw new Error(`Invalid or duplicate source ID: ${id}`);
    }
    sources.set(id, { ...source, id, url, name: source.name || host });
  }
  return sources;
}

function jsonValue(object, path) {
  return path.split('.').reduce((value, key) => value?.[key], object);
}

async function readFeed(source) {
  const response = await fetch(source.url, { signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const payload = await response.json();
  const records = source.records ? jsonValue(payload, source.records) : payload;
  if (!Array.isArray(records)) throw new Error('Expected a JSON array');
  const rows = records.flatMap(parent => {
    const items = source.items ? jsonValue(parent, source.items) : [parent];
    return (items || []).map(item => Object.fromEntries(
      Object.entries(source.fields).map(([field, path]) => {
        const prefix = '$parent.';
        const value = path.startsWith(prefix) ? jsonValue(parent, path.slice(prefix.length)) : jsonValue(item, path);
        return [field, value ?? ''];
      })
    ));
  });
  return { rows, base: source.linkBase || response.url };
}

function extractPage({ container, rows, fields, keyword }) {
  const root = container ? document.querySelector(container) : document;
  if (!root) throw new Error(`Listing container missing: ${container}`);
  if (!rows) {
    const pattern = new RegExp(keyword, 'i');
    const anchors = root.querySelectorAll('main a[href], [role=main] a[href]');
    return [...(anchors.length ? anchors : root.querySelectorAll('a[href]'))]
      .filter(link => !link.closest('header, nav, footer, aside, [role=navigation]'))
      .map(link => ({
        title: (link.innerText || link.getAttribute('aria-label') || link.title || '').trim(),
        link: link.getAttribute('href'),
        path: link.pathname.split('/').filter(Boolean).at(-1)?.replace(/[-_]/g, ' ') || ''
      }))
      .filter(({ title, path }) => title && pattern.test(`${title} ${path}`))
      .map(({ title, link }) => ({ title, link }));
  }

  return [...root.querySelectorAll(rows)].map(row => Object.fromEntries(
    Object.entries(fields).map(([field, rule]) => {
      const { selector, attribute, line } = typeof rule === 'string' || Array.isArray(rule)
        ? { selector: rule } : rule;
      const choices = Array.isArray(selector) ? selector : [selector];
      for (const choice of choices) {
        const element = choice ? row.querySelector(choice) : row;
        if (!element) continue;
        const raw = attribute ? element.getAttribute(attribute) : element.innerText;
        const value = line === undefined ? raw : raw?.trim().split(/\r?\n/).map(s => s.trim()).filter(Boolean)[line];
        if (value?.trim()) return [field, value.replace(/\s+/g, ' ').trim()];
      }
      return [field, ''];
    })
  ));
}

async function readPage(source, browser) {
  const context = await browser.newContext({ acceptDownloads: false });
  try {
    await context.route('**/*', route => {
      const type = route.request().resourceType();
      return ['image', 'media', 'font'].includes(type) ? route.abort() : route.continue();
    });
    const page = await context.newPage();
    const response = await page.goto(source.url, { waitUntil: 'domcontentloaded', timeout });
    if (response && !response.ok()) throw new Error(`HTTP ${response.status()}`);
    if (source.waitForRows) {
      const root = page.locator(source.container || 'body').first();
      await root.locator(source.rows).first().waitFor({ state: 'attached', timeout });
    } else if (!source.rows) {
      await page.waitForLoadState('load', { timeout: 5000 }).catch(() => {});
    }

    const rows = [];
    const visited = new Set();
    for (let index = 0; index < (source.maxPages || 1); index++) {
      const batch = await page.evaluate(extractPage, { ...source, keyword });
      const signature = JSON.stringify(batch);
      if (visited.has(signature)) break;
      visited.add(signature);
      const base = await page.evaluate(() => document.baseURI);
      rows.push(...batch.map(row => ({
        ...row,
        link: webUrl(row.link, base),
        detail_url: webUrl(row.detail_url, base),
        download_url: webUrl(row.download_url, base)
      })));
      if (!source.next || index + 1 === (source.maxPages || 1)) break;
      const next = page.locator(source.next).first();
      if (!(await next.isVisible()) || !(await next.isEnabled())) break;
      const previous = await page.locator(source.container || 'body').first().innerText();
      await next.click({ timeout: 5000 });
      const changed = await page.waitForFunction(({ selector, previous }) =>
        document.querySelector(selector)?.innerText !== previous,
        { selector: source.container || 'body', previous }, { timeout: 8000 }
      ).then(() => true, () => false);
      if (!changed) break;
    }
    return { rows, base: source.linkBase || page.url() };
  } finally {
    await context.close();
  }
}

function normalize(source, rows, base) {
  const seen = new Set();
  const result = [];
  const scrapedAt = new Date().toISOString();
  for (const row of rows) {
    const title = String(row.title || '').trim();
    if (!title) continue;
    if (source.match && !String(row[source.match.field] || '').toLowerCase().includes(source.match.contains.toLowerCase())) continue;
    const detailUrl = webUrl(row.detail_url, base);
    const downloadUrl = webUrl(row.download_url, base);
    const link = webUrl(row.link, base) || detailUrl || downloadUrl;
    if (!link && !source.rows) continue;
    const key = link || `${row.reference_no || row.ref_no || row.procurement_number || ''}:${title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      ...row,
      id: result.length + 1, source: source.id, source_url: source.url, scraped_at: scrapedAt,
      title, link, detail_url: detailUrl, download_url: downloadUrl,
      organization: row.organization || row.procuring_entity || source.name,
      deadline: String(row.deadline || row.closing_date || '').replace(/^deadline\s*:\s*/i, '')
    });
  }
  return result;
}

let browserPromise;

async function getBrowser() {
  if (!browserPromise) {
    browserPromise = chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
      .then(browser => {
        browser.once('disconnected', () => { browserPromise = undefined; });
        return browser;
      })
      .catch(error => {
        browserPromise = undefined;
        throw error;
      });
  }
  return browserPromise;
}

async function scrape(source) {
  const { rows, base } = source.format === 'json' ? await readFeed(source) : await readPage(source, await getBrowser());
  return normalize(source, rows, base);
}

module.exports = { loadSources, scrape };

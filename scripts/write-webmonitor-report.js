#!/usr/bin/env node
// Turns the web monitor's Playwright JSON report into one line per site, e.g.
// "🟢 Topfactor is UP" / "🔴 Metascience is DOWN". Prints HTML that works both as the email
// body and in $GITHUB_STEP_SUMMARY, and writes the email subject to $GITHUB_OUTPUT as
// `subject` when that variable is set.
//
// Usage: node scripts/write-webmonitor-report.js [test-results/results.json] > report.html
// Env: RUN_URL (optional link to the workflow run)
const fs = require('fs');

const reportPath = process.argv[2] || 'test-results/results.json';
const TITLE_SUFFIX = ' is up and running'; // test titles in tests/webmonitor.spec.ts
const BLOCKED_MESSAGE = "Cloudflare's bot check blocked";

const escapeHtml = (str) =>
  String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function siteStatus(spec) {
  const name = spec.title.replace(TITLE_SUFFIX, '');
  const test = spec.tests[0];
  // `flaky` = passed on a retry, so the site is up.
  if (test?.status === 'expected' || test?.status === 'flaky') return { name, state: 'UP' };

  const result = test?.results?.[test.results.length - 1];
  const message = (result?.error?.message || '').replace(/\x1b\[[0-9;]*m/g, '').trim();
  if (!message) return { name, state: 'NOT CHECKED', reason: 'The test did not finish.' };
  return {
    name,
    state: message.includes(BLOCKED_MESSAGE) ? 'NOT CHECKED' : 'DOWN',
    reason: message.split('\n')[0].replace(/^Error: /, ''),
  };
}

const collectSpecs = (suite) => [...(suite.specs || []), ...(suite.suites || []).flatMap(collectSpecs)];

let sites = [];
try {
  sites = collectSpecs(JSON.parse(fs.readFileSync(reportPath, 'utf-8'))).map(siteStatus);
} catch (err) {
  console.error(`Could not read ${reportPath}: ${err.message}`);
}

const ICONS = { UP: '🟢', DOWN: '🔴', 'NOT CHECKED': '🟡' };
const lines = sites.map(({ name, state, reason }) => {
  const text = state === 'NOT CHECKED' ? 'could not be checked' : `is ${state}`;
  return `<p>${ICONS[state]} ${escapeHtml(name)} ${text}${reason ? `<br><small>${escapeHtml(reason)}</small>` : ''}</p>`;
});
if (!sites.length) lines.push('<p>🟡 No results: the web monitor stopped before checking the sites.</p>');
if (process.env.RUN_URL) lines.push(`<p><a href="${escapeHtml(process.env.RUN_URL)}">View the workflow run</a></p>`);
console.log(lines.join('\n'));

if (process.env.GITHUB_OUTPUT) {
  const names = (state) => sites.filter((s) => s.state === state).map((s) => s.name).join(', ');
  const parts = [];
  if (names('DOWN')) parts.push(`🔴 ${names('DOWN')} DOWN`);
  if (names('NOT CHECKED')) parts.push(`🟡 ${names('NOT CHECKED')} not checked`);
  if (!sites.length) parts.push('🟡 No results');
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `subject=Web monitor: ${parts.join(', ') || '🟢 All sites are UP'}\n`);
}

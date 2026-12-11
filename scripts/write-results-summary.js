#!/usr/bin/env node
// Reads the merged Playwright JSON report (see merge.config.ts) and prints a markdown
// overview for $GITHUB_STEP_SUMMARY: overall totals, a per-browser results table, and the
// list of failed and flaky tests (with each one's full error in a collapsible block), so a
// run can be reviewed on its Summary page without downloading any artifact.
//
// Usage: node scripts/write-results-summary.js <merged-results.json> >> "$GITHUB_STEP_SUMMARY"
//        node scripts/write-results-summary.js <merged-results.json> --notice
// Env: TITLE (heading, default "Test results"), BROWSERS (comma-separated, so a browser
// whose run produced no report still gets a row), EXPECTED_SHARDS / FOUND_SHARDS (optional),
// COLLAPSE=true (fold the results table and failure list into a <details> block, used by
// the per-shard summaries so the merged one is the first open table on the page).
//
// --notice prints the totals as `::notice` workflow commands instead of markdown (run it
// without redirecting stdout). GitHub lists notices in the Annotations box at the top of
// the run's Summary page, above every job summary - the only place a later job (the merge
// job) can put something above the earlier shard jobs' summaries.
const fs = require("fs");

const reportPath =
  process.argv.slice(2).find((arg) => !arg.startsWith("--")) ||
  "merged-results/results.json";
const noticeMode = process.argv.includes("--notice");
const collapse = process.env.COLLAPSE === "true";
const title = process.env.TITLE || "Test results";
const MAX_ERROR_LINES = 25;

function stripAnsi(str) {
  return (str || "").replace(/\x1b\[[0-9;]*m/g, "");
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

// Markdown table cells: no pipes or newlines, and no raw HTML (GitHub would render it).
function escapeCell(str) {
  return escapeHtml(str).replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

// Workflow command escaping (as in @actions/core): the message, and additionally the
// `key=value` properties, which are split on ',' and ':'.
function escapeData(str) {
  return String(str)
    .replace(/%/g, "%25")
    .replace(/\r/g, "%0D")
    .replace(/\n/g, "%0A");
}

function escapeProperty(str) {
  return escapeData(str).replace(/:/g, "%3A").replace(/,/g, "%2C");
}

function stripMarkdown(str) {
  return String(str)
    .replace(/^>\s*/, "")
    .replace(/\*\*|`/g, "")
    .trim();
}

function formatDuration(ms) {
  const totalSeconds = Math.round((ms || 0) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

const emptyCounts = () => ({
  total: 0,
  passed: 0,
  failed: 0,
  flaky: 0,
  skipped: 0,
  duration: 0,
});

function walk(suite, titlePath, byProject, failures) {
  for (const spec of suite.specs || []) {
    for (const test of spec.tests || []) {
      const project = test.projectName || "default";
      const counts = (byProject[project] ||= emptyCounts());
      counts.total += 1;
      counts.duration += (test.results || []).reduce(
        (sum, r) => sum + (r.duration || 0),
        0,
      );
      if (test.status === "expected") counts.passed += 1;
      else if (test.status === "unexpected") counts.failed += 1;
      else if (test.status === "flaky") counts.flaky += 1;
      else counts.skipped += 1;

      if (test.status !== "unexpected" && test.status !== "flaky") continue;
      const failedResult =
        [...test.results]
          .reverse()
          .find((r) => r.status !== "passed" && r.status !== "skipped") ||
        test.results[test.results.length - 1];
      const error = stripAnsi(
        failedResult?.error?.message ||
          failedResult?.errors?.[0]?.message ||
          "Unknown error",
      ).trim();
      failures.push({
        status: test.status,
        project,
        title: [...titlePath, spec.title].join(" › "),
        location: `${spec.file}:${spec.line}`,
        attempts: (test.results || []).length,
        errorFirstLine: error.split("\n")[0] || "Unknown error",
        error,
      });
    }
  }
  for (const child of suite.suites || []) {
    walk(
      child,
      [...titlePath, child.title].filter(Boolean),
      byProject,
      failures,
    );
  }
}

const out = [];
out.push(`## ${title}\n`);

let report = null;
if (!fs.existsSync(reportPath)) {
  out.push(
    `> ❌ No JSON report at \`${reportPath}\` - the test run may have stopped before writing its report.`,
  );
} else {
  try {
    report = JSON.parse(fs.readFileSync(reportPath, "utf-8"));
  } catch (err) {
    out.push(
      `> ❌ Could not parse \`${reportPath}\`: ${escapeHtml(err.message)}`,
    );
  }
}

if (report) {
  const byProject = {};
  const failures = [];
  for (const suite of report.suites || []) walk(suite, [], byProject, failures);

  for (const browser of (process.env.BROWSERS || "")
    .split(",")
    .map((b) => b.trim())
    .filter(Boolean)) {
    byProject[browser] ||= null; // null = no report from this browser
  }

  const totals = emptyCounts();
  for (const counts of Object.values(byProject)) {
    if (!counts) continue;
    for (const key of Object.keys(totals)) totals[key] += counts[key];
  }

  const expectedShards = Number(process.env.EXPECTED_SHARDS || 0);
  const foundShards = Number(process.env.FOUND_SHARDS || 0);
  const incomplete = expectedShards > 0 && foundShards < expectedShards;

  let verdict;
  if (totals.failed > 0) verdict = "❌ **FAILED**";
  else if (incomplete || totals.total === 0) verdict = "⚠️ **INCOMPLETE**";
  else if (totals.flaky > 0) verdict = "✅ **PASSED** (with flaky tests)";
  else verdict = "✅ **PASSED**";

  const passRate =
    totals.total - totals.skipped > 0
      ? `${(((totals.passed + totals.flaky) / (totals.total - totals.skipped)) * 100).toFixed(1)}%`
      : "-";

  out.push(
    `**Result:** ${verdict} &nbsp;·&nbsp; **Pass rate:** ${passRate} &nbsp;·&nbsp; **Wall clock:** ${formatDuration(report.stats?.duration)}`,
  );
  if (incomplete) {
    out.push(
      `\n> ⚠️ Only ${foundShards} of ${expectedShards} test runs uploaded a report - the numbers below are missing tests.`,
    );
  }
  out.push("");

  if (noticeMode) {
    const plainVerdict = verdict.replace(/\*\*/g, "");
    const line = (c) =>
      `${c.total} tests · ✅ ${c.passed} passed · ❌ ${c.failed} failed · ⚠️ ${c.flaky} flaky · ⏭️ ${c.skipped} skipped · test time ${formatDuration(c.duration)}`;
    const notices = [
      [
        title,
        `Result: ${plainVerdict} · Pass rate: ${passRate} · Wall clock: ${formatDuration(report.stats?.duration)}` +
          `${incomplete ? ` · only ${foundShards} of ${expectedShards} shards reported` : ""}` +
          ` · All: ${line(totals)}`,
      ],
    ];
    const projects = Object.keys(byProject).sort();
    if (projects.length > 1) {
      for (const project of projects) {
        const c = byProject[project];
        notices.push([
          `${title} - ${project}`,
          c ? line(c) : "no report",
        ]);
      }
    }
    for (const [noticeTitle, message] of notices) {
      console.log(
        `::notice title=${escapeProperty(noticeTitle)}::${escapeData(message)}`,
      );
    }
    process.exit(0);
  }

  if (collapse) {
    out.push(
      "<details><summary><b>Results table and failed tests of this run</b></summary>\n",
    );
  }

  out.push(
    "| Browser | Total | ✅ Passed | ❌ Failed | ⚠️ Flaky | ⏭️ Skipped | Test time |",
  );
  out.push("|---|---:|---:|---:|---:|---:|---:|");
  for (const project of Object.keys(byProject).sort()) {
    const c = byProject[project];
    if (!c) {
      out.push(`| ${escapeCell(project)} | - | - | - | - | - | _no report_ |`);
      continue;
    }
    out.push(
      `| ${escapeCell(project)} | ${c.total} | ${c.passed} | ${c.failed} | ${c.flaky} | ${c.skipped} | ${formatDuration(c.duration)} |`,
    );
  }
  out.push(
    `| **All** | **${totals.total}** | **${totals.passed}** | **${totals.failed}** | **${totals.flaky}** | **${totals.skipped}** | **${formatDuration(totals.duration)}** |`,
  );
  out.push("");

  failures.sort((a, b) => {
    if (a.status !== b.status) return a.status === "unexpected" ? -1 : 1;
    return (
      a.project.localeCompare(b.project) || a.location.localeCompare(b.location)
    );
  });

  if (failures.length === 0) {
    out.push("All tests passed. ✅");
  } else {
    const failedCount = failures.filter(
      (f) => f.status === "unexpected",
    ).length;
    const flakyCount = failures.length - failedCount;
    out.push(
      `### Failed tests (${failedCount})${flakyCount ? ` and flaky tests (${flakyCount})` : ""}\n`,
    );
    out.push("| # | Status | Browser | Test | Location | Attempts | Error |");
    out.push("|---:|---|---|---|---|---:|---|");
    failures.forEach((f, i) => {
      const status = f.status === "unexpected" ? "❌ failed" : "⚠️ flaky";
      out.push(
        `| ${i + 1} | ${status} | ${escapeCell(f.project)} | ${escapeCell(f.title)} | \`${escapeCell(f.location)}\` | ${f.attempts} | ${escapeCell(f.errorFirstLine)} |`,
      );
    });
    out.push("");

    out.push("<details><summary><b>Full error messages</b></summary>\n");
    failures.forEach((f, i) => {
      const lines = f.error.split("\n");
      const shown = lines.slice(0, MAX_ERROR_LINES).join("\n");
      const more =
        lines.length > MAX_ERROR_LINES
          ? `\n... (${lines.length - MAX_ERROR_LINES} more lines in the HTML report)`
          : "";
      out.push(
        `**${i + 1}. [${escapeHtml(f.project)}] ${escapeHtml(f.title)}** - \`${escapeHtml(f.location)}\``,
      );
      out.push("```");
      out.push((shown + more).replace(/```/g, "'''"));
      out.push("```");
    });
    out.push("</details>\n");
  }

  if (collapse) out.push("</details>\n");
}

if (noticeMode) {
  // Only reached when there was no report to read.
  console.log(
    `::warning title=${escapeProperty(title)}::${escapeData(stripMarkdown(out.slice(1).join(" ")))}`,
  );
  process.exit(0);
}

console.log(out.join("\n"));

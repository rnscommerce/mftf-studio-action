/**
 * What the tests' Allure results say, on the run's page: a table of the tests
 * and why each failed one failed. Where one failed, a page of its own as well,
 * which holds the screenshots.
 *
 *   node report.mjs <results folder> <page to write>
 */
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [folder, page] = process.argv.slice(2);
const summary = (text) => appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);

const escaped = (text) =>
  text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
/** Text in a Markdown table's cell, none of it read as Markdown or HTML. */
const cell = (text) =>
  escaped(text)
    .replace(/[\\`*_[\]|~]/g, (ch) => `&#${ch.charCodeAt(0)};`)
    .replace(/\s+/g, ' ');

const lasted = (ms) => {
  const seconds = Math.max(1, Math.round(ms / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
};

/** The steps down to the one that failed, the outermost first. */
function failedSteps(steps = []) {
  const step = steps.find((one) => one.status === 'failed' || one.status === 'broken');
  return step === undefined ? [] : [step.name.trim(), ...failedSteps(step.steps)];
}

function readTest(file) {
  const result = JSON.parse(readFileSync(path.join(folder, file), 'utf8'));
  const label = (name) => result.labels.find((one) => one.name === name)?.value;
  const passed = result.status === 'passed';
  const shot = passed ? undefined : result.attachments.find((one) => one.type === 'image/png');
  return {
    name: label('testMethod') ?? result.name,
    title: result.name.replace(/^\[NO TESTCASEID\]: /, ''),
    outcome: passed ? 'Passed' : result.status === 'skipped' ? 'Skipped' : 'Failed',
    start: result.start,
    time: lasted(result.stop - result.start),
    // The browser's session and the exception's own class follow what went wrong.
    why: (result.statusDetails?.message ?? '').split(/\n\s*\(Session info|\n[\w\\]+\(\d+\) in /)[0].trim(),
    steps: failedSteps(result.steps),
    shot: shot && readFileSync(path.join(folder, shot.source)).toString('base64'),
  };
}

const tests = existsSync(folder)
  ? readdirSync(folder)
      .filter((file) => file.endsWith('-result.json'))
      .map(readTest)
      .sort((a, b) => a.start - b.start)
  : [];

if (tests.length === 0) {
  summary('### No test was run\n\nThe Tests step says why.');
  process.exit(0);
}

const failed = tests.filter((test) => test.outcome === 'Failed');
const count = (n, what) => `${n} ${n === 1 ? 'test' : 'tests'} ${what}`;
const heading =
  failed.length === 0
    ? count(tests.length, 'run, none failed')
    : `${failed.length} of ${count(tests.length, 'failed')}`;

summary(
  [
    `### ${heading}`,
    '',
    '| Test | Result | Time |',
    '| --- | --- | --- |',
    ...tests.map(
      (test) =>
        `| ${cell(test.name)}<br>${cell(test.title)} | ${test.outcome}${
          test.why === '' ? '' : `<br>${cell(test.why)}`
        } | ${test.time} |`,
    ),
    '',
  ].join('\n'),
);

if (failed.length === 0) process.exit(0);

writeFileSync(
  page,
  `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escaped(heading)}</title>
<style>
  :root { color-scheme: light dark; --line: light-dark(#d1d9e0, #3d444d); --muted: light-dark(#59636e, #9198a1); }
  body { font: 16px/1.5 system-ui, sans-serif; max-width: 1100px; margin: 0 auto; padding: 32px 16px 64px; }
  h1 { font-size: 24px; }
  h2 { font-size: 20px; margin: 0; }
  section { border-top: 1px solid var(--line); margin-top: 32px; padding-top: 24px; }
  p { margin: 4px 0; }
  .muted { color: var(--muted); }
  .why { white-space: pre-wrap; overflow-wrap: anywhere; margin: 16px 0; }
  img { display: block; max-width: 100%; border: 1px solid var(--line); margin-top: 16px; }
</style>
<h1>${escaped(heading)}</h1>
${failed
  .map(
    (test) => `<section>
<h2>${escaped(test.name)}</h2>
<p class="muted">${escaped(test.title)}, ${test.time}</p>
<p class="why">${escaped(test.why)}</p>
${test.steps.length === 0 ? '' : `<p>Failed at: ${test.steps.map(escaped).join(' &rsaquo; ')}</p>`}
${test.shot === undefined ? '' : `<img alt="The browser when ${escaped(test.name)} failed" src="data:image/png;base64,${test.shot}">`}
</section>`,
  )
  .join('\n')}
</html>
`,
);
appendFileSync(process.env.GITHUB_OUTPUT, `page=${page}\n`);

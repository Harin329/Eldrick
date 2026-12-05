// Builds src/data/courses.json, the BC and WA courses you can pick from on
// the Add course screen instead of typing in the pars.
//
// The course list comes from the Pro-U1 course picker's offline snapshot of
// TheGrint's directory (every Washington and British Columbia course, with
// its page URL). That has the total par but not the par of each hole, so
// this reads the scorecard from each course's page on TheGrint. A course
// whose page has no readable scorecard is left out rather than guessed.
//
//   node scripts/build-course-catalog.js path/to/pro-u1/src/data/golf/snapshot.json
//
// About one page a second, so the whole list takes ten minutes or so.
const fs = require('fs');
const path = require('path');

const REGIONS = { canada: 'BC', 'us/washington': 'WA' };
const DELAY_MS = 800;
const OUT = path.join(__dirname, '..', 'src', 'data', 'courses.json');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const text = (html) =>
  html
    .replace(/<!--.*?-->/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .trim();

const cells = (row) => [...row.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((m) => text(m[1]));

/**
 * Par for each hole, from the scorecard table: the header row numbers the
 * holes (with Out / In / Total columns between them), and the row headed
 * "Par" holds the pars in the same columns.
 */
function parsePars(html) {
  for (const [table] of html.matchAll(/<table[\s\S]*?<\/table>/g)) {
    const rows = [...table.matchAll(/<tr[\s\S]*?<\/tr>/g)].map((m) => cells(m[0]));
    const header = rows.find((r) => r[0] === 'Hole');
    const parRow = rows.find((r) => r[0] === 'Par');
    if (!header || !parRow) continue;
    const pars = [];
    header.forEach((label, i) => {
      if (/^\d+$/.test(label)) pars[Number(label) - 1] = Number(parRow[i]);
    });
    if (pars.length > 0 && pars.every((p) => Number.isInteger(p) && p >= 3 && p <= 6)) return pars;
  }
  return null;
}

function displayName(course) {
  return course.variant ? `${course.clubName} – ${course.variant}` : course.clubName;
}

async function main() {
  const snapshotPath = process.argv[2];
  if (!snapshotPath) {
    console.error('Usage: node scripts/build-course-catalog.js path/to/snapshot.json');
    process.exit(1);
  }
  const snapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
  const catalog = [];
  const skipped = [];

  for (const [region, label] of Object.entries(REGIONS)) {
    for (const course of snapshot.regions[region] ?? []) {
      let pars = null;
      try {
        const res = await fetch(course.url, { headers: { 'User-Agent': 'eldrick-course-catalog' } });
        if (res.ok) pars = parsePars(await res.text());
      } catch {
        // Counted as skipped below.
      }
      const name = displayName(course);
      if (!pars || (course.holes && pars.length !== course.holes)) {
        skipped.push(`${name} (${course.url})`);
      } else {
        catalog.push({ id: course.id, name, city: course.city ?? '', region: label, pars });
      }
      process.stdout.write(`\r${catalog.length} read, ${skipped.length} skipped`);
      await sleep(DELAY_MS);
    }
  }

  catalog.sort((a, b) => a.name.localeCompare(b.name));
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(
    OUT,
    '[\n' + catalog.map((c) => '  ' + JSON.stringify(c)).join(',\n') + '\n]\n',
  );
  console.log(`\nWrote ${catalog.length} courses to ${path.relative(process.cwd(), OUT)}.`);
  if (skipped.length) console.log(`Skipped (no readable scorecard):\n  ${skipped.join('\n  ')}`);
}

main();

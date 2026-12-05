// Builds src/data/courses.json, the BC and WA courses you can pick from on
// the Add course screen instead of typing in the pars.
//
// The course list comes from the Pro-U1 course picker's offline snapshot of
// TheGrint's directory (every Washington course, and every Canadian one west
// of 114.5°W, with its page URL). Alberta courses in that strip are dropped. That has the total par but not the par of each hole, so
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

/**
 * The BC–Alberta border: the continental divide from the US border up to
 * Yellowhead Pass, then 120°W. Points are [latitude, longitude]; between
 * them it's a straight line, close enough to put every border town with a
 * golf course on the right side (Elkford and Golden in BC; Kananaskis,
 * Banff, Jasper and Grande Cache in Alberta).
 */
const DIVIDE = [
  [49.0, -114.06],
  [49.63, -114.69], // Crowsnest Pass
  [50.0, -114.72],
  [50.53, -115.2],
  [50.87, -115.65],
  [51.17, -115.9],
  [51.45, -116.29], // Kicking Horse Pass
  [52.0, -116.9],
  [52.45, -117.4],
  [52.89, -118.46], // Yellowhead Pass
  [53.8, -120.0],
];

function inBritishColumbia({ lat, lng }) {
  if (lat >= 60) return false; // Yukon and the Northwest Territories
  if (lat >= DIVIDE[DIVIDE.length - 1][0]) return lng < -120;
  for (let i = 1; i < DIVIDE.length; i++) {
    const [lat1, lng1] = DIVIDE[i - 1];
    const [lat2, lng2] = DIVIDE[i];
    if (lat <= lat2) {
      const border = lng1 + ((Math.max(lat, lat1) - lat1) / (lat2 - lat1)) * (lng2 - lng1);
      return lng < border;
    }
  }
  return false;
}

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

/** TheGrint's city, without a province or state standing in for it or tacked on. */
function cleanCity(city) {
  const trimmed = (city ?? '').replace(/,\s*(b\.?c\.?|wa)$/i, '').trim();
  return /^(british columbia|washington|bc|wa)$/i.test(trimmed) ? '' : trimmed;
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
      if (label === 'BC' && !inBritishColumbia(course)) continue;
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
        catalog.push({ id: course.id, name, city: cleanCity(course.city), region: label, pars });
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

if (require.main === module) main();

module.exports = { cleanCity, inBritishColumbia, parsePars };

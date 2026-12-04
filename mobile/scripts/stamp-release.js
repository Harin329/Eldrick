// Writes src/release.json with the commit being shipped, so the app can show
// which commit it's running (Play → App, at the bottom). The Update and Build
// workflows run this just before publishing; the committed file is blank.
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const git = (args) => execSync(`git ${args}`, { encoding: 'utf8' }).trim();

const release = {
  commit: git('rev-parse --short=7 HEAD'),
  message: git('log -1 --format=%s'),
};
fs.writeFileSync(path.join(__dirname, '..', 'src', 'release.json'), JSON.stringify(release, null, 2) + '\n');
console.log(`Stamped ${release.commit}: ${release.message}`);

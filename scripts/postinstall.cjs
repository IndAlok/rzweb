const fs = require('fs');
const path = require('path');

const src = path.join(__dirname, '..', 'node_modules', 'coi-serviceworker', 'coi-serviceworker.min.js');
const dest = path.join(__dirname, '..', 'public', 'coi-serviceworker.min.js');

if (fs.existsSync(src)) {
  // the page has one worker, so this one takes shared files too.
  fs.writeFileSync(dest, `if (typeof window === 'undefined') importScripts('share.js');\n${fs.readFileSync(src, 'utf8')}`);
  console.log('Copied coi-serviceworker.min.js to public/');
} else {
  console.warn('coi-serviceworker not found, skipping copy');
}

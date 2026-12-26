// Writes the two @font-face rules with the font files inside them as data: URIs.
//
//   node tools/inline_fonts.js            print the stylesheet
//   node tools/inline_fonts.js --apply    replace site/assets/css/fonts.css with it
//   node tools/inline_fonts.js --revert   put the version that points at the .woff2 files back
//
// When is this needed? A page shown inside a sandboxed frame has no origin of its own, so the browser
// treats its font requests as cross-origin. If the host does not answer them with an
// Access-Control-Allow-Origin header, the fonts are refused and the page falls back to system fonts.
// Fonts inside the stylesheet need no request at all. The cost: about 24 KB more to download, and a stylesheet of
// 95 KB that must arrive before the first paint (at 1.6 megabits per second: about 3.0 s instead of 0.8 s in our test).
'use strict';
const fs = require('fs'), path = require('path');
const CSS = path.join(__dirname, '..', 'site', 'assets', 'css', 'fonts.css'), FONTS = path.join(__dirname, '..', 'site', 'assets', 'fonts');
const FACES = [
  { family: 'Martian Mono', file: 'martian-mono-latin-wdth-normal.woff2', extra: '  font-weight: 100 800;\n  font-stretch: 75% 112.5%;\n' },
  { family: 'Atkinson Hyperlegible Next', file: 'atkinson-hyperlegible-next-latin-wght-normal.woff2', extra: '  font-weight: 200 800;\n' }
];
const HEAD = '/* The two typefaces, and nothing else. Both are SIL Open Font License 1.1 (licence texts are beside the files).\n * Kept apart from site.css so that the files can be swapped for data: URIs without touching anything else. */\n';
function build(inline) {
  return HEAD.replace('*/', inline === false ? '*/' : '*/\n/* This copy holds the fonts as data: URIs. Made by tools/inline_fonts.js --apply; undo with --revert. */') + FACES.map(f =>
    '@font-face {\n  font-family: "' + f.family + '";\n  src: url("' + (inline === false ? '../fonts/' + f.file : 'data:font/woff2;base64,' + fs.readFileSync(path.join(FONTS, f.file)).toString('base64')) +
    '") format("woff2");\n' + f.extra + '  font-style: normal;\n  font-display: swap;\n}\n').join('');
}
if (require.main === module) {
  if (process.argv[2] === '--apply') { fs.writeFileSync(CSS, build(true)); console.log('fonts.css now holds the fonts as data: URIs (' + fs.statSync(CSS).size + ' bytes)'); }
  else if (process.argv[2] === '--revert') { fs.writeFileSync(CSS, build(false)); console.log('fonts.css points at the .woff2 files again (' + fs.statSync(CSS).size + ' bytes)'); }
  else process.stdout.write(build(true));
}
module.exports = { build };

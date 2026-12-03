// Turns dist-single/index.html into a page fragment for publishing as a claude.ai artifact
// (the host adds its own <html>/<head>/<body> skeleton). The inlined JS contains strings like
// "<style:" and "</head>", so the tags are located by position, not by regex.
import { readFileSync, writeFileSync } from 'node:fs';
const html = readFileSync('dist-single/index.html', 'utf8');
const sStart = html.indexOf('<script type="module"');
const sEnd = html.lastIndexOf('</script>') + '</script>'.length;
const cStart = html.indexOf('<style', sEnd);
const cEnd = html.lastIndexOf('</style>') + '</style>'.length;
if (sStart < 0 || cStart < 0 || cEnd < cStart) throw new Error('Unexpected build layout');
const head = html.slice(0, sStart);
const title = head.match(/<title>[\s\S]*?<\/title>/)[0];
const metaSides = head.match(/<meta name="claude:viewport-fit-sides"[^>]*>/)[0];
const fonts = [...head.matchAll(/<link rel="(?:preconnect|stylesheet)"[^>]*>/g)].map((m) => m[0]).join('\n');
const out = [title, metaSides, fonts, html.slice(cStart, cEnd), '<div id="root"></div>', html.slice(sStart, sEnd)].join('\n');
writeFileSync('dist-single/artifact.html', out);
console.log('artifact.html', (out.length / 1024).toFixed(0), 'KB');

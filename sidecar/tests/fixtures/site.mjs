// A tiny website for end-to-end checks of the command-line tool.
//
//   node site.mjs <port> [v2]
//
// "v2" serves the same site after a release: one price edited, one page
// added, one page removed. Capturing both and comparing them should report
// exactly 1 changed, 1 added, 1 removed and 2 unchanged pages.

import http from 'node:http';

const port = Number(process.argv[2] ?? 8080);
const v2 = process.argv[3] === 'v2';

const layout = (title, body) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${title} | Fixture Co.</title>
<style>
  body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #1c2430; background: #f6f4ee; }
  header, main { max-width: 760px; margin: 0 auto; padding: 24px; }
  nav a { margin-right: 16px; color: #0b5c6b; }
  .card { background: #fff; border: 1px solid #d8d4c8; padding: 20px; margin-top: 16px; }
  .price { font-size: 40px; font-weight: 700; }
</style>
</head>
<body>
<header><nav>
  <a href="/">Home</a><a href="/pricing">Pricing</a><a href="/about">About</a>
</nav></header>
<main>${body}</main>
</body>
</html>`;

// The page that comes and goes is linked only from the page that changes
// anyway, so the pages meant to be unchanged really are identical.
const pages = {
  '/': layout('Home', '<h1>Fixture Co.</h1><p>A small site that stands still so it can be photographed.</p>'),
  '/pricing': layout(
    'Pricing',
    `<h1>Pricing</h1><div class="card"><p>Standard plan</p><p class="price">$${v2 ? 49 : 45}</p></div>
     <p>${v2 ? '<a href="/changelog">What changed</a>' : '<a href="/legacy">Older plans</a>'}</p>`,
  ),
  '/about': layout('About', '<h1>About</h1><p>Nothing on this page ever changes.</p>'),
  ...(v2
    ? { '/changelog': layout('Changelog', '<h1>Changelog</h1><p>The standard plan has a new price.</p>') }
    : { '/legacy': layout('Legacy', '<h1>Legacy</h1><p>This page is retired in the next release.</p>') }),
};

http
  .createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/robots.txt') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('User-agent: *\nAllow: /\n');
      return;
    }
    const html = pages[path];
    res.writeHead(html ? 200 : 404, { 'content-type': html ? 'text/html; charset=utf-8' : 'text/plain' });
    res.end(html ?? 'Not found');
  })
  .listen(port, '127.0.0.1', () => console.log(`fixture site${v2 ? ' (v2)' : ''} on http://127.0.0.1:${port}`));

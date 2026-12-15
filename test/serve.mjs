// A tiny static file server for the demo and the tests.
//   node test/serve.mjs [port]   then open http://127.0.0.1:8080/demo/
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
};

export function serve(port = 8080, host = '127.0.0.1') {
  const server = createServer(async (request, response) => {
    try {
      let path = decodeURIComponent(new URL(request.url, 'http://x').pathname);
      if (path.endsWith('/')) path += 'index.html';
      const file = normalize(join(root, path));
      if (file !== root && !file.startsWith(root + sep)) throw new Error('outside root');
      const body = await readFile(file);
      const headers = {
        'content-type': types[extname(file)] || 'application/octet-stream',
        'cache-control': 'no-store',
        'accept-ranges': 'bytes',
      };
      // A browser asks for parts of a video or a sound, to move about in it.
      const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? '');
      if (range && (range[1] || range[2])) {
        const last = body.length - 1;
        const from = range[1] ? Number(range[1]) : Math.max(0, body.length - Number(range[2]));
        const to = range[1] && range[2] ? Math.min(Number(range[2]), last) : last;
        if (from > to || from > last) {
          response.writeHead(416, { 'content-range': `bytes */${body.length}` }).end();
          return;
        }
        response.writeHead(206, { ...headers, 'content-range': `bytes ${from}-${to}/${body.length}` });
        response.end(body.subarray(from, to + 1));
        return;
      }
      response.writeHead(200, headers);
      response.end(body);
    } catch {
      response.writeHead(404).end('Not found');
    }
  });
  return new Promise((done) => server.listen(port, host, () => done(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2]) || 8080;
  await serve(port);
  console.log(`dot-screen demo: http://127.0.0.1:${port}/demo/`);
}

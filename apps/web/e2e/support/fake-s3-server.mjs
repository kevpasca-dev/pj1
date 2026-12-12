// Server S3 palsu (path-style, objek di memori) untuk E2E browser: tanpa MinIO.
import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? 4199);
const objects = new Map();
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,PUT,HEAD,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': '*',
};

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname === '/health') return res.writeHead(200).end('ok');
  if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
  const key = decodeURIComponent(url.pathname.slice(1));
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    if (req.method === 'PUT') {
      const type = req.headers['content-type'] ?? 'application/octet-stream';
      objects.set(key, { body: Buffer.concat(chunks), type });
      return res.writeHead(200, { ...cors, ETag: '"e2e"' }).end();
    }
    if (req.method === 'DELETE') {
      objects.delete(key);
      return res.writeHead(204, cors).end();
    }
    const object = objects.get(key);
    if (!object) return res.writeHead(404, cors).end();
    const disposition = url.searchParams.get('response-content-disposition');
    res.writeHead(200, {
      ...cors,
      'Content-Type': object.type,
      'Content-Length': object.body.length,
      ...(disposition ? { 'Content-Disposition': disposition } : {}),
    });
    res.end(req.method === 'HEAD' ? undefined : object.body);
  });
}).listen(port, '127.0.0.1', () => console.log(`S3 palsu di ${port}`));

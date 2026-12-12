import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface StoredObject {
  body: Buffer;
  contentType: string;
}

/**
 * Server S3 minimal (path-style) untuk e2e tanpa MinIO: PUT/HEAD/GET/DELETE objek di memori.
 * Tanda tangan tidak diverifikasi, tetapi URL wajib membawa parameter presigned (X-Amz-Signature)
 * atau header Authorization agar kesalahan pemanggilan tetap terdeteksi.
 */
export class FakeS3 {
  readonly objects = new Map<string, StoredObject>();
  private server?: Server;

  async start(): Promise<string> {
    this.server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const key = decodeURIComponent(url.pathname.slice(1)); // "bucket/key"
      const signed = url.searchParams.has('X-Amz-Signature') || !!req.headers.authorization;
      if (!signed) {
        res.writeHead(403).end();
        return;
      }
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const object = this.objects.get(key);
        switch (req.method) {
          case 'PUT':
            this.objects.set(key, {
              body: Buffer.concat(chunks),
              contentType: req.headers['content-type'] ?? 'application/octet-stream',
            });
            res.writeHead(200, { ETag: '"fake"' }).end();
            return;
          case 'HEAD':
          case 'GET':
            if (!object) {
              res
                .writeHead(404, { 'Content-Type': 'application/xml' })
                .end(
                  req.method === 'GET'
                    ? '<Error><Code>NoSuchKey</Code><Message>Not found</Message></Error>'
                    : undefined,
                );
              return;
            }
            res.writeHead(200, {
              'Content-Type': object.contentType,
              'Content-Length': object.body.length,
              ...(url.searchParams.get('response-content-disposition')
                ? { 'Content-Disposition': url.searchParams.get('response-content-disposition')! }
                : {}),
            });
            res.end(req.method === 'GET' ? object.body : undefined);
            return;
          case 'DELETE':
            this.objects.delete(key);
            res.writeHead(204).end();
            return;
          default:
            res.writeHead(405).end();
        }
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop() {
    await new Promise<void>((resolve) =>
      this.server ? this.server.close(() => resolve()) : resolve(),
    );
  }
}

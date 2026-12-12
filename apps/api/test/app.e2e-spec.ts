import { Body, Controller, type INestApplication, Module, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type LoginInput, loginSchema } from '@hris/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { Public } from '../src/auth/decorators.js';

/** Controller khusus test untuk memastikan pipe validasi zod global bekerja. */
@Controller('test-validation')
class ValidationTestController {
  @Public()
  @Post()
  echo(@Body({ schema: loginSchema }) body: LoginInput) {
    return { identifier: body.identifier };
  }
}

@Module({ controllers: [ValidationTestController] })
class ValidationTestModule {}

describe('API (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule, ValidationTestModule],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /api/v1/health → 200 dengan format sukses standar', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(res.body).toMatchObject({ success: true, data: { status: 'ok' } });
    expect(res.headers['x-request-id']).toBeDefined();
  });

  it('GET /api/v1/health/ready → DB, Redis, dan model wajah siap', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200);
    expect(res.body.data).toMatchObject({
      status: 'ok',
      checks: {
        database: { status: 'up' },
        redis: { status: 'up' },
        faceEngine: { status: 'up' },
      },
    });
  });

  it('GET /api/v1/metrics wajib token Bearer & mengekspor metrik Prometheus', async () => {
    const http = () => request(app.getHttpServer());
    await http().get('/api/v1/metrics').expect(401);
    await http().get('/api/v1/metrics').set('Authorization', 'Bearer salah').expect(401);
    await http().get('/api/v1/health').expect(200);
    const res = await http()
      .get('/api/v1/metrics')
      .set('Authorization', `Bearer ${process.env.METRICS_TOKEN}`)
      .expect(200);
    expect(res.headers['content-type']).toContain('text/plain');
    expect(res.text).toContain('hris_http_request_duration_seconds_bucket');
    expect(res.text).toMatch(/route="\/api\/v1\/health"/);
    expect(res.text).toContain('hris_queue_jobs{queue="report-export",state="waiting"}');
    expect(res.text).toContain('hris_process_cpu_user_seconds_total');
    // Tanpa data pribadi: tidak ada email/ID karyawan di label.
    expect(res.text).not.toMatch(/@|employee_id/);
  });

  it('memasang header keamanan dari helmet', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('route tidak dikenal → 404 dengan format error standar', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/tidak-ada').expect(404);
    expect(res.body).toMatchObject({
      success: false,
      error: { statusCode: 404, code: 'NOT_FOUND' },
      path: '/api/v1/tidak-ada',
    });
  });

  it('body tidak valid → 400 dengan detail validasi', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/test-validation')
      .send({ identifier: 'bu', password: '' })
      .expect(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.message).toBe('Validasi gagal');
    expect(res.body.error.details).toEqual(
      expect.arrayContaining([expect.stringContaining('password')]),
    );
  });

  it('body valid → 201 dan data dibungkus', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/test-validation')
      .send({ identifier: 'budi@corp.id', password: 'rahasia123' })
      .expect(201);
    expect(res.body).toEqual({ success: true, data: { identifier: 'budi@corp.id' } });
  });

  it('PrismaService tersedia lewat DI (koneksi dibuka saat query pertama)', () => {
    const prisma = app.get(PrismaService);
    expect(typeof prisma.employee.findMany).toBe('function');
    expect(typeof prisma.$transaction).toBe('function');
  });

  it('Swagger JSON tersedia', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs-json').expect(200);
    expect(res.body.info.title).toBe('HRIS Absensi Wajah API');
  });
});

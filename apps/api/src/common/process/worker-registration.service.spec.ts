import type { ConfigService } from '@nestjs/config';
import type { ModuleRef } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import type { Env } from '../../config/env.js';
import { WorkerRegistrationService } from './worker-registration.service.js';

function run(role: Env['PROCESS_ROLE']) {
  const register = vi.fn();
  const moduleRef = { get: vi.fn(() => ({ register })) } as unknown as ModuleRef;
  const config = { get: () => role } as unknown as ConfigService<Env, true>;
  new WorkerRegistrationService(moduleRef, config).onApplicationBootstrap();
  return register;
}

describe('WorkerRegistrationService', () => {
  it('PROCESS_ROLE=api tidak memproses antrean', () => {
    expect(run('api')).not.toHaveBeenCalled();
  });

  it.each(['all', 'worker'] as const)('PROCESS_ROLE=%s mendaftarkan worker', (role) => {
    expect(run(role)).toHaveBeenCalledTimes(1);
  });
});

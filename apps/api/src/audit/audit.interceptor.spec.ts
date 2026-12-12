import { describe, expect, it } from 'vitest';
import { entityForRoute, routeSegments, snake } from './audit.interceptor.js';

describe('penamaan audit dari route', () => {
  it('segmen & entitas', () => {
    expect(routeSegments('/api/v1/employees/:id/face')).toEqual(['employees', ':id', 'face']);
    expect(routeSegments('/api/v:version/leave-requests/:id/cancel')).toEqual([
      'leave-requests',
      ':id',
      'cancel',
    ]);
    expect(entityForRoute('/api/v1/employees/:id')).toBe('employee');
    expect(entityForRoute('/api/v1/leave-requests/:id/cancel')).toBe('leave');
    expect(entityForRoute('/api/v1/approvals/delegations/:id')).toBe('delegation');
    expect(entityForRoute('/api/v1/approvals/:id/approve')).toBe('approval');
    expect(entityForRoute('/api/v1/something-new')).toBe('something_new');
  });

  it('nama handler ke snake_case', () => {
    expect(snake('resetFace')).toBe('reset_face');
    expect(snake('update')).toBe('update');
  });
});

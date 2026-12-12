import { AUDIT_ENTITY_LABEL } from '@hris/shared';

export function entityLabel(entity: string) {
  return AUDIT_ENTITY_LABEL[entity] ?? entity;
}

/** Warna lencana aksi audit: gagal login merah, aksi destruktif kuning. */
export function actionTone(action: string): 'danger' | 'warning' | 'info' | 'neutral' {
  if (action.endsWith('login_failed')) return 'danger';
  if (/(delete|remove|reset|erase|revoke|deactivate)/.test(action)) return 'warning';
  if (action.startsWith('auth.')) return 'info';
  return 'neutral';
}

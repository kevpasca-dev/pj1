/**
 * Conventional Commits. Contoh:
 *   feat(attendance): check-in wajah [T-06.05]
 *   fix(api): perbaiki validasi radius geofence
 */
export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'scope-enum': [
      1,
      'always',
      [
        'api',
        'web',
        'shared',
        'ui',
        'database',
        'face',
        'auth',
        'attendance',
        'leave',
        'infra',
        'ci',
        'deps',
        'docs',
        'prd',
      ],
    ],
    'subject-case': [0],
  },
};

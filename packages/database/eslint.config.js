import { baseConfig } from '@hris/eslint-config/base';

export default [...baseConfig, { ignores: ['src/generated/**'] }];

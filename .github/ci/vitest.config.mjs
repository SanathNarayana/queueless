// CI must not depend on the developer's unrelated, untracked Vitest configs.
import { fileURLToPath } from 'node:url';

export default {
  resolve: { tsconfigPaths: true },
  test: {
    root: fileURLToPath(new URL('../../apps/api/', import.meta.url)),
    globals: true,
    include: ['src/**/*.spec.ts'],
  },
};

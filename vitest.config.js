import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      'sdk/db': path.resolve(__dirname, 'test/mocks/sdk-db.js'),
      sdk: path.resolve(__dirname, 'test/mocks/sdk.js'),
    },
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.js'],
  },
});

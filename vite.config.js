import { defineConfig } from 'vite';
import { viteStaticCopy } from 'vite-plugin-static-copy';

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
  },
  plugins: [
    viteStaticCopy({
      targets: [
        { src: 'js/*', dest: 'js' },
        { src: 'css/*', dest: 'css' },
        { src: 'icons/*', dest: 'icons' },
        { src: 'src/styles/*', dest: 'src/styles' },
        { src: 'sw.js', dest: '.' },
        { src: 'manifest.webmanifest', dest: '.' },
        { src: '.nojekyll', dest: '.' },
      ],
    }),
  ],
  test: {
    exclude: ['**/node_modules/**', '**/dist/**', 'tests/rules/**', 'tests/e2e/**'],
    include: ['tests/**/*.test.js'],
    environment: 'node',
  },
});

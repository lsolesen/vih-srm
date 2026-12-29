import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import { viteStaticCopy } from 'vite-plugin-static-copy';

/**
 * Vite-plugin der skriver `dist/sw.js` med aktuel `package.json`-version
 * og automatisk precacher alle genererede bundles i `dist/assets/`.
 * @returns {import('vite').Plugin}
 */
function srmServiceWorkerPlugin() {
  return {
    name: 'srm-service-worker-manifest',
    closeBundle() {
      const root = process.cwd();
      const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
      const distDir = path.join(root, 'dist');
      const assetsDir = path.join(distDir, 'assets');
      const swSourcePath = path.join(root, 'sw.js');
      const swDistPath = path.join(distDir, 'sw.js');
      if (!fs.existsSync(distDir) || !fs.existsSync(swSourcePath)) return;

      /** @type {string[]} */
      const bundleAssets = [];
      if (fs.existsSync(assetsDir)) {
        for (const name of fs.readdirSync(assetsDir).sort()) {
          if (name.endsWith('.map')) continue;
          bundleAssets.push(`'./assets/${name}'`);
        }
      }

      let swCode = fs.readFileSync(swSourcePath, 'utf8');
      swCode = swCode.replace(
        /const APP_VERSION = ['"][^'"]+['"];/,
        `const APP_VERSION = '${pkg.version}';`
      );
      swCode = swCode.replace(
        /\/\*\s*__VITE_BUNDLE_ASSETS__\s*\*\//,
        bundleAssets.length > 0 ? `${bundleAssets.join(',\n  ')},` : ''
      );
      fs.writeFileSync(swDistPath, swCode, 'utf8');
    },
  };
}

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
        { src: 'manifest.webmanifest', dest: '.' },
        { src: '.nojekyll', dest: '.' },
      ],
    }),
    srmServiceWorkerPlugin(),
  ],
  test: {
    exclude: ['**/node_modules/**', '**/dist/**', 'tests/rules/**', 'tests/e2e/**'],
    include: ['tests/**/*.test.js'],
    environment: 'node',
  },
});

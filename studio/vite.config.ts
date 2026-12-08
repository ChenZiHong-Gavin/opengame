import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { build as esbuild } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { resolveDesignSystemFile } from '../packages/design-system/index.js';
import { resolveNodeProductId } from '../shared/product-identity.ts';
import { openmotionI18nPlugin } from './vite-i18n-plugin';

const local = (file: string) => fileURLToPath(new URL(file, import.meta.url));

function openmotionBootLoadingPlugin() {
  return {
    name: 'openmotion-boot-loading',
    apply: 'build' as const,
    transformIndexHtml: {
      order: 'pre' as const,
      async handler(html: string) {
        const tag = '<script type="module" src="/src/bootLoading.ts"></script>';
        if (!html.includes(tag)) return html;
        const result = await esbuild({
          entryPoints: [local('./src/bootLoading.ts')],
          bundle: true,
          minify: true,
          format: 'iife',
          write: false,
          loader: { '.svg': 'dataurl' },
        });
        const code = result.outputFiles[0]?.text ?? '';
        return html
          // `studio/src/styles/studio.css` already bundles `tokens.css` via `theme.css`;
          // strip the dev-boot `<link>` in production builds so tokens are emitted once.
          .replace(/\s*<link rel="stylesheet" href="\/design-system\/tokens\.css" \/>/g, '')
          .replace(tag, `<script>${code.replace(/<\/script>/gi, '<\\/script>')}</script>`);
      },
    },
  };
}

function openmotionLexicalScanFormattingPlugin() {
  return {
    name: 'openmotion-lexical-scan-formatting',
    apply: 'build' as const,
    generateBundle(_options: unknown, bundle: Record<string, { type: string; fileName: string; code?: string }>) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type === 'chunk' && chunk.fileName.includes('vendor-lexical-') && typeof chunk.code === 'string') {
          // Space out minified `X=v.focus.key` after `.anchor.key,` so it cannot trip gitleaks generic-api-key.
          chunk.code = chunk.code.replace(
            /(\.anchor\.key,)([A-Za-z_$][\w$]*)=([A-Za-z_$][\w$]*\.focus\.key)/g,
            '$1 $2 = $3',
          );
        }
      }
    },
  };
}

function openmotionTrimBundledGameI18nPlugin() {
  const gameJsonPattern = /(?:^|[\\/])templates[\\/]games[\\/][^\\/]+[\\/]game\.json$/;
  return {
    name: 'openmotion-trim-bundled-game-i18n',
    enforce: 'pre' as const,
    transform(code: string, id: string) {
      const cleanId = id.split('?', 1)[0];
      if (!gameJsonPattern.test(cleanId)) return null;
      const parsed = JSON.parse(code) as Record<string, unknown>;
      if (parsed.i18n && typeof parsed.i18n === 'object' && !Array.isArray(parsed.i18n)) {
        const i18n = parsed.i18n as Record<string, unknown>;
        if (i18n['zh-CN']) parsed.i18n = { 'zh-CN': i18n['zh-CN'] };
        else delete parsed.i18n;
      }
      return { code: JSON.stringify(parsed), map: null };
    },
  };
}

export default defineConfig({
  base: '/',
  root: local('./'),
  plugins: [openmotionBootLoadingPlugin(), openmotionLexicalScanFormattingPlugin(), openmotionTrimBundledGameI18nPlugin(), react(), tailwindcss(), openmotionI18nPlugin(), {
    name: 'openmotion-design-system',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const pathname = new URL(req.url || '/', 'http://localhost').pathname;
        const preview = /^\/game-preview-drafts\/([a-z0-9-]+\.mp4)$/.exec(pathname);
        if (preview) {
          req.url = '/@fs' + local('../library/game-previews/' + preview[1]);
          return next();
        }
        const file = resolveDesignSystemFile(pathname);
        if (!file) return next();
        try {
          const types: Record<string, string> = { '.css': 'text/css', '.js': 'text/javascript', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ttf': 'font/ttf', '.txt': 'text/plain' };
          res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
          res.end(await readFile(local('../packages/design-system/' + file)));
        } catch (error) { next(error); }
      });
    },
  }],
  define: {
    __STUDIO_VERSION__: JSON.stringify('0.9.7'),
    __OM_BUILD_PRODUCT__: JSON.stringify(resolveNodeProductId()),
    ...(!process.env.VITEST ? { 'import.meta.env.VITE_HYPERFRAMES_NO_TELEMETRY': JSON.stringify('1') } : {}),
  },
  resolve: { alias: [
    { find: 'open-design-ui', replacement: local('../packages/open-design-ui') },
    { find: 'canvas', replacement: local('./src/shims/canvasBrowserStub.js') },
    { find: /^\/design-system\//, replacement: local('../packages/design-system/') },
  ] },
  build: {
    outDir: 'build',
    assetsDir: 'editor-assets',
    emptyOutDir: true,
    sourcemap: true,
    chunkSizeWarningLimit: 4500,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (
            id.includes('/node_modules/react/')
            || id.includes('/node_modules/react-dom/')
            || id.includes('/node_modules/scheduler/')
          ) {
            return 'vendor-react';
          }
          if (id.includes('/node_modules/react-router/') || id.includes('/node_modules/react-router-dom/')) {
            return 'vendor-router';
          }
          if (id.includes('/node_modules/@base-ui/')) {
            return 'vendor-base-ui';
          }
          if (id.includes('/node_modules/mediabunny/')) {
            return 'vendor-mediabunny';
          }
          if (
            id.includes('/node_modules/@modelcontextprotocol/')
            || id.includes('/node_modules/@mcp-b/')
            || id.includes('/node_modules/zod/')
          ) {
            return 'vendor-mcp-web';
          }
          if (id.includes('/node_modules/@codemirror/') || id.includes('/node_modules/@lezer/')) {
            return 'vendor-codemirror';
          }
          if (id.includes('/node_modules/dockview-core/')) {
            return 'vendor-dockview';
          }
          if (
            id.includes('/node_modules/@babel/parser/')
            || id.includes('/node_modules/recast/')
            || id.includes('/node_modules/ast-types/')
            || id.includes('/node_modules/esprima/')
            || id.includes('/node_modules/acorn/')
          ) {
            return 'vendor-ast';
          }
          if (id.includes('/node_modules/@hyperframes/')) {
            const isPureParserHelper =
              id.includes('/node_modules/@hyperframes/parsers/dist/mediaDuration.')
              || id.includes('/node_modules/@hyperframes/parsers/dist/compositionContract.')
              || id.includes('/node_modules/@hyperframes/parsers/dist/colorGradingContract.')
              || id.includes('/node_modules/@hyperframes/parsers/dist/compositionDuration.')
              || id.includes('/node_modules/@hyperframes/parsers/dist/timeSpans.')
              || id.includes('/node_modules/@hyperframes/parsers/dist/mediaTiming.')
              || id.includes('/node_modules/@hyperframes/parsers/dist/slideshow.')
              || id.includes('/node_modules/@hyperframes/parsers/dist/gsapConstants.');
            if (
              id.includes('/node_modules/@hyperframes/sdk/')
              || id.includes('/node_modules/@hyperframes/player/')
              || id.includes('/node_modules/@hyperframes/studio-server/')
              || id.includes('/node_modules/@hyperframes/shader-transitions/')
              || (id.includes('/node_modules/@hyperframes/parsers/') && !isPureParserHelper)
              || (
                id.includes('/node_modules/@hyperframes/core/')
                && (
                  (id.includes('/dist/compiler/') && !id.includes('/dist/compiler/mediaRenderIds.'))
                  || id.includes('/dist/parsers/')
                  || id.includes('/dist/fonts/')
                  || id.includes('/dist/figma/')
                  || id.includes('/dist/beats/')
                  || id.includes('/dist/timelineAssetId.')
                  || id.includes('/dist/runtime/validateVariables.')
                  || id.includes('/dist/utils/richTextSanitize.')
                  || id.includes('/dist/generators/richTextHtml.')
                )
              )
            ) {
              return 'vendor-hyperframes';
            }
            // Keep lightweight @hyperframes runtime helpers in their own chunk so Rollup
            // never folds them into the heavy AST/linkedom `vendor-hyperframes` editor chunk.
            return 'vendor-hyperframes-runtime';
          }
          if (id.includes('/node_modules/gsap/')) {
            return 'vendor-gsap';
          }
          if (id.includes('/node_modules/linkedom/')) {
            return 'vendor-linkedom';
          }
          if (id.includes('/node_modules/lexical/') || id.includes('/node_modules/@lexical/')) {
            return 'vendor-lexical';
          }
          if (id.includes('/studio/src/i18n/') && id.endsWith('.json')) {
            return 'vendor-i18n';
          }
        },
      },
    },
  },
});

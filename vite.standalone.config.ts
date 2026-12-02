import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

function hardenStandaloneHtmlPlugin(): Plugin {
  return {
    name: 'harden-standalone-html',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const htmlAsset = bundle['index.html'];
        if (!htmlAsset || htmlAsset.type !== 'asset' || typeof htmlAsset.source !== 'string') {
          return;
        }
        let html = htmlAsset.source;

        // Inline SVG favicon as data URI and drop relative apple-touch-icon so file:// has zero broken local requests
        const iconPath = path.resolve(import.meta.dirname, 'public', 'icon.svg');
        if (fs.existsSync(iconPath)) {
          const svgRaw = fs.readFileSync(iconPath, 'utf8').trim();
          const dataUri = `data:image/svg+xml,${encodeURIComponent(svgRaw)}`;
          html = html.replace(
            /<link\s+rel="icon"[^>]*href="[^"]*icon\.svg"[^>]*\/?>/i,
            `<link rel="icon" type="image/svg+xml" href="${dataUri}" />`
          );
        }
        html = html.replace(/<link\s+rel="apple-touch-icon"[^>]*\/?>\s*/i, '');

        // Extract the single inlined bundle <script> from <head>, strip module/crossorigin, and move after #root in <body>
        const headCloseIdx = html.lastIndexOf('</head>');
        const scriptTagStart = html.search(/<script\b[^>]*>/i);
        const scriptTagEnd = html.lastIndexOf('</script>');
        if (
          scriptTagStart !== -1 &&
          scriptTagEnd > scriptTagStart &&
          (headCloseIdx === -1 || scriptTagEnd < headCloseIdx)
        ) {
          const openTagEnd = html.indexOf('>', scriptTagStart);
          const scriptBody = html.slice(openTagEnd + 1, scriptTagEnd);
          html = `${html.slice(0, scriptTagStart)}${html.slice(scriptTagEnd + '</script>'.length)}`;
          html = html.replace(
            /<style([^>]*?)\s+crossorigin(?:="[^"]*")?([^>]*)>/gi,
            '<style$1$2>'
          );
          const rootTag = '<div id="root"></div>';
          const rootInsertIdx = html.lastIndexOf(rootTag);
          if (rootInsertIdx !== -1) {
            const afterRoot = rootInsertIdx + rootTag.length;
            html = `${html.slice(0, afterRoot)}\n    <script>${scriptBody}</script>${html.slice(afterRoot)}`;
          }
        }

        // Verify exact 1 unescaped </script> closing tag, non-truncated bundle, and placement after #root
        const closeMatches = html.match(/<\/script\b[^>]*>/gi) || [];
        const rootPos = html.lastIndexOf('<div id="root"></div>');
        const scriptOpenPos = html.indexOf('<script>', rootPos);
        const scriptClosePos = html.lastIndexOf('</script>');
        const bodyLen = scriptClosePos - scriptOpenPos;
        if (
          closeMatches.length !== 1 ||
          rootPos === -1 ||
          scriptOpenPos <= rootPos ||
          scriptClosePos <= scriptOpenPos ||
          bodyLen < 350_000
        ) {
          this.error(
            `Standalone HTML script integrity check failed (closeMatches=${closeMatches.length}, rootPos=${rootPos}, scriptOpenPos=${scriptOpenPos}, scriptClosePos=${scriptClosePos}, bodyLen=${bodyLen}).`
          );
        }

        htmlAsset.source = html;
      },
    },
  };
}

export default defineConfig({
  publicDir: false,
  plugins: [
    react(),
    tailwindcss(),
    viteSingleFile({ removeViteModuleLoader: false }),
    hardenStandaloneHtmlPlugin(),
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, '.'),
    },
  },
  build: {
    outDir: 'dist-standalone',
    emptyOutDir: true,
    assetsInlineLimit: 10_000_000,
    cssCodeSplit: false,
    rollupOptions: {
      output: {
        format: 'iife',
        name: 'AlchemyCrucibleApp',
      },
    },
  },
});

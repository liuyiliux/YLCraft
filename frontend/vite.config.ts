import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import AutoImport from 'unplugin-auto-import/vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '')
  const apiProxyTarget = env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:8000'
  /* Docker Desktop 的 Windows bind mount 不产生 inotify 事件，Vite 会一直吐旧模块、
     改代码看不到效果。容器里用轮询监听（compose 注入 VITE_WATCH_POLLING=true），本地直跑不受影响。 */
  const watchPolling = env.VITE_WATCH_POLLING === 'true'

  return {
  plugins: [
    react(),
    AutoImport({
      imports: ['react', 'react-router-dom'],
      dts: 'src/auto-imports.d.ts',
    }),
  ],
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true,
    watch: watchPolling ? { usePolling: true, interval: 300 } : undefined,
    proxy: {
      '/api': {
        target: apiProxyTarget,
        changeOrigin: true,
        secure: false,
        ws: true,
        configure: (proxy, options) => {
          proxy.on('proxyReq', (proxyReq, req, res) => {
            console.log(`[Proxy] ${req.method} ${req.url} -> ${apiProxyTarget}${req.url}`);
          });
          proxy.on('error', (err, req, res) => {
            console.error('[Proxy Error]', err);
          });
        },
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      output: {
        manualChunks: (id: string) => {
          const normalized = id.replace(/\\/g, '/')
          if (normalized.indexOf('node_modules') >= 0) {
            return 'vendor'
          }
        },
      },
    },
  },
  }
})

import vue from '@vitejs/plugin-vue'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ['API_PORT', 'WEB_PORT'])
  return {
    root: 'web',
    plugins: [vue()],
    build: { outDir: '../dist', emptyOutDir: true },
    server: {
      host: '127.0.0.1',
      port: Number(env.WEB_PORT || 5173),
      strictPort: true,
      // 保留路径末尾的斜杠，避免把前端的 /api.ts 模块也代理到后端。
      proxy: { '/api/': 'http://127.0.0.1:' + (env.API_PORT || 3000) },
    },
  }
})

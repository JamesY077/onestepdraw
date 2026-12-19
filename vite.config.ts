import { defineConfig } from 'vite'
import { readFileSync } from 'node:fs'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { resolve } from 'node:path'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))

export default defineConfig({
  plugins: [vue(), tailwindcss()],
  define: {
    // 版本号只从 package.json 取，避免界面、安装包与更新清单各写一份。
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(pkg.version),
  },
  resolve: {
    alias: {
      '@': resolve(import.meta.dirname, 'src'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5500,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'https://aiping.cn',
        changeOrigin: true,
        secure: true,
      },
      // V2Fun 产物（高斯点云 PLY / 预览视频）放在 oss-cn-1.v2fun.art，
      // 该 OSS 桶不返回 CORS 头，浏览器必须走同源反代才能读取模型字节。
      // 生产环境对应 Nginx 的 location /v2fun-assets/（见 DEPLOYMENT.md）。
      '/v2fun-assets': {
        target: 'https://oss-cn-1.v2fun.art',
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path.replace(/^\/v2fun-assets/, ''),
      },
      // Seedream 生成图存放在 volces 的 TOS 桶，同样不返回 CORS 头。
      // 前端把背景图换成 Blob URL 后才能参与画布导出（否则 PNG 会被跨域污染）。
      // 生产环境对应 Nginx 的 location /ai-image-assets/（见 DEPLOYMENT.md）。
      '/ai-image-assets': {
        target: 'https://ark-acg-cn-beijing.tos-cn-beijing.volces.com',
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path.replace(/^\/ai-image-assets/, ''),
      },
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 5500,
    strictPort: true,
  },
  build: {
    // 高斯点云渲染器包含 WASM，仅在首次打开 PLY 时加载。
    chunkSizeWarningLimit: 2800,
  },
})

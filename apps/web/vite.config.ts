import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { z } from 'zod';

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const target = env.API_PROXY_TARGET;
  if (command === 'serve') {
    const result = z
      .url()
      .refine(
        (value) => URL.canParse(value) && ['http:', 'https:'].includes(new URL(value).protocol),
      )
      .safeParse(target);
    if (!result.success)
      throw new Error('Set API_PROXY_TARGET in apps/web/.env to an HTTP(S) URL.');
  }
  return {
    plugins: [react(), tailwindcss()],
    server: { proxy: target ? { '/api': { target, changeOrigin: true } } : {} },
  };
});

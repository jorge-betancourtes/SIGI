import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [tailwindcss()],
  build: {
    rollupOptions: {
      input: {
        main: "index.html",
        app: "app.html",
        recuperar: 'recuperar.html',
        restablecer: 'restablecer.html',
        verificar: 'verificar.html',
      },
    },
  },
});

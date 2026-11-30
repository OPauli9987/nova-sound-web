import { defineConfig } from 'vitest/config';

// Las pruebas nunca usan la BD del .env (Neon): DATABASE_URL vacío hace que cualquier
// acceso fuera de PGlite falle en local. JWT_SECRET fijo solo para pruebas.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // Cada archivo levanta su propia BD PGlite y hace logins con bcrypt; en paralelo la preparación puede pasar de 10 s
    hookTimeout: 60000,
    testTimeout: 30000,
    env: {
      DATABASE_URL: '',
      DB_HOST: '127.0.0.1',
      DB_PORT: '1',
      JWT_SECRET: 'secreto-solo-para-pruebas-nova-sound',
    },
  },
});

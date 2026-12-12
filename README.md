# PenguSnake 🐧🐍

**Code. Connect. Create.** — La comunidad tecnológica de AtDev Dev.

Un espacio amigable para amantes de Linux, programadores, makers, colaboradores del software libre y personas curiosas por la tecnología.

## Decisiones de producto

- Registro público mediante Google y GitHub OAuth.
- Modo invitado para explorar publicaciones y comunidades públicas.
- Dos feeds: personalizado ("Para ti") y cronológico ("Recientes").
- Perfiles propios de PenguSnake, independientes de AtDev Accounts.
- Cultura hacker amistosa, herramientas para desarrolladores y comunidad juvenil.
- Privacidad, accesibilidad, moderación y seguridad desde el inicio.

## Arquitectura inicial

- `apps/web`: React + TypeScript + Vite (PWA).
- `services/api`: Cloudflare Workers + Hono.
- `packages/shared`: contratos TypeScript compartidos.
- PostgreSQL (Neon): usuarios, publicaciones, relaciones y comunidades.
- Almacenamiento de objetos compatible con Tigris para medios.

## OAuth

Las credenciales se configuran como secretos de despliegue; nunca se suben al repositorio:

- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`
- `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`
- `DATABASE_URL`, `SESSION_SECRET`

Los callback URLs dependen del dominio de despliegue y deben registrarse en las consolas de Google y GitHub.

## Desarrollo

Requiere Node.js 20+ y npm.

```sh
npm install
npm run dev
```

## Estado

Desarrollo temprano. Este primer hito prepara la aplicación web, la API y los contratos compartidos. El inicio de sesión real se habilitará después de configurar las aplicaciones OAuth y las migraciones de base de datos. No se deben presentar botones de autenticación como funcionales hasta completar esa configuración.

# Local development setup

Requirements: JDK 21, Maven 3.9+, Node.js 22, npm, and MySQL 8.

1. Create a MySQL database named `sargcrm` and a dedicated local user with privileges on that database.
2. Copy `.env.example` to `.env.local`; replace every placeholder and keep that file untracked. Export the variables from it in the shell that launches the backend.
3. Export the variables from `.env.local` and start the API with `cd backend && mvn spring-boot:run`. The API listens on port 8080 and Flyway applies migrations on startup.
4. In a separate shell, run `cd frontend && npm ci && npm run dev`. The Vite development server listens on all interfaces and proxies `/api` and `/ws` to the local API, so the browser does not need a separate forwarded API URL.
5. Open `http://localhost:5173/setup` once and create the first Admin using `SETUP_TOKEN` from `.env.local`. Setup closes permanently after that Admin is created. Sign in at `http://localhost:5173/login`.
6. Users added by an Admin receive a temporary password and must change it at `/change-password` before using other API modules. HR can view the user directory but cannot create, edit, reset, or deactivate users.

For production configuration, release checks, backups, and recovery, see [operations.md](./operations.md) and [backup-restore.md](./backup-restore.md). AWS-specific deployment is not included.

The API health check is at `http://localhost:8080/actuator/health`. The access token stays in browser memory; the rotating refresh token is an HttpOnly cookie. For local HTTP development, set `REFRESH_COOKIE_SECURE=false`; production must use HTTPS and set it to `true`.

The root `npm run dev`, `npm run build`, `npm run lint`, and `npm run typecheck` commands forward to `frontend/`. The backend requires a reachable MySQL instance and does not fall back to an embedded database. No development users are seeded; production never gets shared sample passwords.

## Docker deployment

Docker Compose runs a private MySQL 8 service, the Spring Boot API, and a production Nginx frontend. Only the frontend is published to the host; the database and API have no host ports. Compose creates persistent database and private-upload volumes.

1. Ensure `.env.local` contains strong, unique `DB_PASSWORD`, `JWT_SECRET`, and `SETUP_TOKEN` values. Use `REFRESH_COOKIE_SECURE=true` for production HTTPS.
2. Run `docker compose --env-file .env.local up -d --build`.
3. Open `http://localhost/` (or the configured `HTTP_PORT`). For public access, terminate HTTPS at a trusted load balancer or TLS proxy in front of this frontend; do not expose the API or database directly.
4. Use `docker compose --env-file .env.local logs -f backend` to inspect startup and migration errors, and `docker compose --env-file .env.local down` to stop the services. Do not use `down -v` unless intentionally deleting the database and uploaded-file volumes.

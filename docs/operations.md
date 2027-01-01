# Operations and deployment

This guide covers provider-neutral production operations. AWS-specific deployment is intentionally out of scope.

## Runtime configuration

Configure the API through environment variables; do not commit production values:

- `DB_URL`, `DB_USERNAME`, and `DB_PASSWORD`: dedicated MySQL 8 database and least-privilege account.
- `JWT_SECRET`: at least 32 bytes of high-entropy secret material; keep identical across API replicas.
- `SETUP_TOKEN`: high-entropy setup secret. The setting is required at API startup; rotate it after first-admin setup. The one-time setup state prevents setup from being reused.
- `CORS_ORIGINS`: exact HTTPS origin(s) serving the frontend; do not use a wildcard with credentials.
- `UPLOAD_DIR`: durable private storage outside the web root, writable only by the API process.
- `REFRESH_COOKIE_SECURE=true`: required for HTTPS deployments.
- `VITE_API_URL`: API base URL embedded at frontend build time; set it before building the frontend.
- `TRUSTED_PROXY_REGEX`: Java regular expression matching only the reverse proxy's source IP addresses. The default `^$` trusts no forwarded headers.

Use a TLS-terminating reverse proxy, enforce HTTPS, restrict database network access to API hosts, and keep application and database credentials in the deployment platform's secret manager. Give the API process only the filesystem and database permissions it needs. Do not expose MySQL or the private upload directory publicly.

The repository's `compose.yaml` builds the API and frontend and keeps MySQL/API ports private; the frontend's Nginx config proxies REST and WebSocket traffic to the backend and overwrites client-supplied forwarding headers. Spring's native forwarded-header support trusts only addresses matched by `TRUSTED_PROXY_REGEX`; by default, forwarded headers are ignored. Set an anchored regex for the exact proxy source addresses in the deployment environment, and keep the backend reachable only from those proxies. Do not trust broad private-network ranges. If another load balancer sits in front of Nginx, configure Nginx real-IP processing for only that load balancer's documented address ranges before relying on its forwarded client address.

## Build and release

1. Build and validate the frontend with `npm ci`, `npm run typecheck`, `npm run lint`, and `npm run build` from the repository root.
2. Build and test the API with Java 21 and `mvn verify` from `backend/`. Integration tests require a reachable MySQL 8 instance and the environment variables described in [setup.md](./setup.md).
3. Take and verify a database backup before releasing schema changes.
4. Deploy the API and frontend as one compatible release. On API startup, Flyway applies pending migrations. Never enable Hibernate schema updates or edit a migration that has already run; add a new migration instead.
5. Confirm `/actuator/health` is healthy, sign in with a test account, and smoke-test a role-scoped read and a private file download.
6. After first-admin setup, remove `SETUP_TOKEN` from the runtime environment. Keep refresh cookies secure and verify the CORS origin list.

For a container deployment, set secrets in an ignored `.env.local` file and run `docker compose --env-file .env.local up -d --build`. The Compose database uses an internal-only network and a persistent volume; the API and private uploads also use persistent storage. The built-in Nginx listens on the configured HTTP port and supports SPA fallback, REST proxying, and WebSocket upgrades. Terminate HTTPS at a trusted edge, set `REFRESH_COOKIE_SECURE=true`, and expose only the frontend service to public traffic. Do not remove volumes during routine updates.

Use a controlled rolling deployment only when all API replicas run compatible application versions and share the same database and JWT secret. Observe migration logs and application errors during rollout. Avoid automatic rollback of an applied database migration; restore a verified backup or deploy a forward-fix migration.

## Backups and recovery

Back up the MySQL database and `UPLOAD_DIR` together. They contain related metadata and private attachments; restoring only one can leave missing files or orphaned metadata. Encrypt backups in transit and at rest, restrict access, and retain them according to the organization's data-retention policy.

Use the commands in [backup-restore.md](./backup-restore.md) for database exports. For filesystem backups, preserve file contents and permissions while keeping the copy outside the web root. Schedule backups, monitor their success, and periodically test a full restore into an isolated environment. After restore, verify database connectivity, Flyway schema version, actuator health, and retrieval of representative private attachments.

## Monitoring and incident response

- Monitor `/actuator/health`, API availability, MySQL capacity, disk space for `UPLOAD_DIR`, and backup completion.
- Alert on repeated authentication failures, unexpected 4xx/5xx spikes, and sustained database or storage errors. Avoid logging passwords, bearer tokens, refresh cookies, collection-link tokens, or uploaded file contents.
- Preserve `audit_logs` and relevant service logs for authorized investigations. Restrict access and retention to operational need.
- If a signing secret, setup token, or database credential is exposed, rotate it through the secret manager and revoke affected sessions or credentials. Treat exposed collection URLs as compromised and revoke any affected link that has not already been used.
- If private upload storage is unavailable, restore the matching backup and verify file metadata before re-enabling downloads.

This application does not include a provider-specific deployment manifest or automated AWS provisioning.

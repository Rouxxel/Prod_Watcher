# Tech Stack & Verification Commands

## 1. Stack & Key Dependencies

- The frontend uses TypeScript 5, React 19, TanStack React Start 1.168.60 and Router 1.170.41, TanStack Query 5, Vite 7, Tailwind CSS 4 and Radix UI. CI uses Node.js 22 with npm 11.6.2 and `frontend/package-lock.json`.
- The backend uses Java 17, Spring Boot 3.3.5, Spring Data JPA, Spring Security, Flyway and Gradle Wrapper 8.10.2. Supabase supplies PostgreSQL, Auth and Storage. The backend includes Jedis 5.2.0 for Redis.
- Backend tests use JUnit Platform and H2. GitHub Actions uses Ubuntu 24.04. The backend workflow also builds the Docker image and scans it with Trivy. The security workflow runs Gitleaks and an advisory npm audit.

## 2. Canonical CLI Commands

Run each command in the indicated component directory. For PowerShell, replace `./gradlew` with `.\gradlew.bat`. The commands below come from the manifests and workflows.

| Operation | frontend/ | backend/ |
| --- | --- | --- |
| Install | `npm ci` | The wrapper resolves dependencies during the build. |
| Development | `npm run dev` | `./gradlew bootRun` loads the local environment and connects to the configured database. |
| Build | `npm run build` | `./gradlew bootJar --no-daemon -x test` produces `build/libs/app.jar`. CI runs tests separately first. |
| Standalone typecheck | No script or CI step defines one. | Java compilation runs during the build. |
| Lint and formatting | `npm run lint` and `npm run format:check` | No dedicated task appears in the build or CI. |
| Single test class | No frontend test script. | `./gradlew test --tests com.prodwatch.api.service.TransactionServiceTest` |
| Full test suite | No frontend test script. | `./gradlew test --no-daemon` |

For PostgreSQL connection recovery, build the backend JAR and run `bash src/test/postgres/fresh-install.sh --check-pool-recovery` in `backend/`. Docker Compose provisions the database and API for this check. See the [operator guide](../../backend/README.md#closed-database-connections) for interpreting validation warnings.

The CI definitions are in [frontend.yml](../../.github/workflows/frontend.yml), [backend.yml](../../.github/workflows/backend.yml) and [security.yml](../../.github/workflows/security.yml).

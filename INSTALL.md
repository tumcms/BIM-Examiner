# BIM Examiner — Installation Guide

## Prerequisites

| Tool | Minimum version | Notes |
|------|----------------|-------|
| [Docker Desktop](https://www.docker.com/products/docker-desktop/) | 24 | Includes Docker Compose v2 |
| Git | any | For cloning the repository |

No local Python or Node.js installation is required — everything runs inside Docker containers.

---

## 1. Clone the repository

```bash
git clone https://github.com/tumcms/BIM-Examiner.git
cd BIM-Examiner
```

---

## 2. Create the Docker network

The `docker-compose.yaml` expects a pre-existing external network called `bim-examiner-app`.  
Create it once on your machine:

```bash
docker network create bim-examiner-app
```

---

## 3. Configure environment variables

Create a `.env` file in the repository root (next to `docker-compose.yaml`):

```bash
cp .env.example .env
```

Minimum required variables:

```dotenv
# PostgreSQL password used by both the database and the backend
POSTGRES_PASSWORD=changeme
```

The following variables have working defaults for local development and do not need to be changed unless you deploy to a different host/port:

| Variable | Default | Description |
|----------|---------|-------------|
| `POSTGRES_PASSWORD` | *(required)* | Password for the `bimexaminer` PostgreSQL user |
| `CORS_ORIGINS` | `http://localhost:5173` | Comma-separated list of allowed frontend origins |
| `VITE_API_BASE_URL` | `http://localhost:8000` | URL the browser uses to reach the backend API |
| `DATA_DIR` | `/data` | Path inside the backend container where uploaded files are stored |

---

## 4. Build and start all services

```bash
# from the repository root
docker compose -f docker-compose.yaml up -d --build
```

This starts three containers:

| Container | Port | Description |
|-----------|------|-------------|
| `bim-examiner-database` | `5432` | PostgreSQL 16 database |
| `bim-examiner-backend` | `8000` | FastAPI backend + IFC processing |
| `bim-examiner-frontend` | `5173` | React / Vite frontend (dev server) |

The backend automatically runs Alembic database migrations on startup.

---

## 5. Verify the installation

Open the following URLs in your browser:

- **Frontend:** <http://localhost:5173>
- **Backend API docs (Swagger):** <http://localhost:8000/docs>
- **Health check:** <http://localhost:8000/health>

---

## 6. Stopping and restarting

```bash
# Stop all containers (data is preserved in Docker volumes)
docker compose down

# Stop and remove all data volumes (full reset)
docker compose down -v
```

---

## Updating after a code change

```bash
docker compose -f docker-compose.yaml up -d --build
```

Docker will only rebuild the images that have changed.

---

## Troubleshooting

### Backend fails to start — "database not ready"
The backend waits for a PostgreSQL health check before starting. If it still fails, increase the `start_period` in the `docker-compose.yaml` healthcheck for `bim-examiner-database`.

### Port already in use
Change the host-side port mapping in `docker-compose.yaml`, e.g. `"8001:8000"` for the backend, and update `VITE_API_BASE_URL` accordingly.

### IFC → XKT conversion not working
The backend image bundles `xeokit-convert` via Node.js 18. Verify it is available inside the container:

```bash
docker compose exec bim-examiner-backend convert2xkt --version
```

### Viewing container logs

```bash
docker compose logs -f bim-examiner-backend
docker compose logs -f bim-examiner-frontend
docker compose logs -f bim-examiner-database
```

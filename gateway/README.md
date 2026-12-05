# API gateway (Caddy)

HTTPS and load balancing in front of the Album backend. `Album/start.sh` starts it when Docker is running, together with a second, read-only backend instance.

| Path | Goes to |
| --- | --- |
| Any non-GET request, `/api/search*` | primary `127.0.0.1:3200` |
| Other `GET /api/*` | primary and replica `127.0.0.1:3201`, round-robin, health-checked every 10 s |

- Address: `https://localhost:3443`, bound to 127.0.0.1. The certificate comes from Caddy's own local CA (`tls internal`); the web app's dev proxy accepts it. For curl, export the root certificate once:
  ```
  docker cp album-gateway:/data/caddy/pki/authorities/local/root.crt ./caddy-root.crt
  curl --cacert caddy-root.crt https://localhost:3443/api/health
  ```
- Every answer carries `X-Album-Instance: primary|replica`, so load balancing can be checked from outside.
- Logs: `docker logs album-gateway` (JSON access log, one line per request).
- Stop: `docker compose -f gateway/compose.yaml down`.

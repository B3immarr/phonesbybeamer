# phonesbybeamer

Premium phone catalog — Dubai sourced, Kenya delivered.

**Tech stack:** Node.js + Express + SQLite + Multer + Sharp · Vanilla JS frontend · Docker + Caddy

---

## Project Structure

```
phonesbybeamer/
├── server.js          # Express backend
├── public/
│   ├── index.html     # Storefront (served at /phones)
│   └── admin.html     # Admin panel (served at /phonesadmin)
├── data/              # Created on first run (not in git)
│   ├── db/            # SQLite database
│   └── uploads/       # Phone images (WebP)
├── Dockerfile
├── docker-compose.yml
├── Caddyfile
├── .env.example
└── package.json
```

If `npm install` fails on Windows with `better-sqlite3`, `node-gyp`, or Visual Studio build errors, switch to Node 20 LTS and retry.

---

## Local Development

```bash
# 0. Use Node 20 LTS
# This project currently fails on Node 22 because better-sqlite3 falls back
# to a native build on Windows.

# 1. Install dependencies
npm install

# 2. Copy env file
cp .env.example .env
# Edit .env with your values

# 3. Start dev server
npm run dev
# Storefront → http://localhost:3000
# Admin      → http://localhost:3000/admin
```

---

## Production Deployment (Ubuntu VPS)

### Prerequisites

- Ubuntu 22.04+ VPS
- Docker & Docker Compose installed
- Caddy installed natively (not in Docker)
- Domain pointed to your server

### 1. Install Docker

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
newgrp docker
```

### 2. Install Caddy

```bash
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update && sudo apt install caddy
```

### 3. Clone & Configure

```bash
cd /opt
git clone https://github.com/youruser/phonesbybeamer.git
cd phonesbybeamer

# Create env file
cp .env.example .env
nano .env
# Set ADMIN_PASSWORD and SESSION_SECRET
# Generate session secret: openssl rand -hex 64
```

### 4. Prepare Data Directories

```bash
mkdir -p data/db data/uploads
chmod 777 data/db data/uploads
```

### 5. Build & Start

```bash
docker compose up -d --build
# Check logs
docker compose logs -f
```

### 6. Configure Caddy

Edit your Caddyfile (usually `/etc/caddy/Caddyfile`):

```
yourdomain.com {
    handle_path /phones* {
        reverse_proxy 127.0.0.1:3000
    }

    handle_path /phonesadmin* {
        rewrite * /admin{path}
        reverse_proxy 127.0.0.1:3000
    }

    redir / /phones 302
}
```

Reload Caddy:

```bash
sudo systemctl reload caddy
```

### 7. Verify

- Storefront: `https://yourdomain.com/phones`
- Admin: `https://yourdomain.com/phonesadmin`

---

## Updating the App

```bash
cd /opt/phonesbybeamer
git pull
docker compose up -d --build
```

To update just the HTML (no rebuild needed):

```bash
git pull
# public/ is bind-mounted — changes are live immediately
```

---

## Admin Panel Features

- **Dashboard** — stats overview (total, available, sold, featured, brands)
- **Phones** — full CRUD, search, inline featured/sold toggles
- **Add/Edit phone** — all fields, drag-and-drop image upload (up to 15), set primary image
- **Settings** — WhatsApp number, business name, tagline, location

---

## Environment Variables

| Variable         | Description                              | Required |
|------------------|------------------------------------------|----------|
| `ADMIN_PASSWORD` | Admin panel password                     | Yes      |
| `SESSION_SECRET` | Express session secret (64-byte hex)     | Yes      |
| `PORT`           | App port (default: 3000)                 | No       |
| `NODE_ENV`       | `production` or `development`            | No       |

---

## Database

SQLite database lives at `data/db/phones.db`. Back it up regularly:

```bash
# Simple backup script
cp /opt/phonesbybeamer/data/db/phones.db /backups/phones-$(date +%Y%m%d).db
```

---

## Notes

- Images are auto-converted to WebP (max 1200×1200, 85% quality) using Sharp
- Live exchange rates fetched from `api.exchangerate-api.com` with hardcoded fallbacks
- `public/` is bind-mounted so HTML changes don't require a container rebuild
- Sessions persist across restarts via SQLite session store

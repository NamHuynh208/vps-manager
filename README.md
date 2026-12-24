# VPS manager

[![CI](https://github.com/NamHuynh208/vps-manager/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/NamHuynh208/vps-manager/actions/workflows/ci.yml)

One web page to look after all my servers: CPU, memory and disk at a glance, Docker containers and systemd services with their logs, and an SSH terminal with file transfer. It works on a phone too.

**Live demo:** https://ssh.namprojects.site/demo/ (made-up servers and a simulated terminal, no account needed)

![VPS manager on a laptop](docs/desktop.webp)

I run several small servers and used to look after them with Portainer, Beszel and Uptime Kuma. This app replaced all three.

## What it does

- **Overview**: uptime, load, CPU, memory, disk, and temperature where the machine reports it.
- **Containers**: grouped by Compose project, with start, stop, restart and logs.
- **Services**: systemd units and hand-started processes with their ports and resource use. Operating system services are read-only, and the server refuses to touch them even when the API is called directly.
- **Terminal**: a full SSH session in the browser, with upload and download over SFTP. Large files go up in 20 MB chunks.

Nothing is installed on the servers being managed. The app connects over SSH and reads `/proc`, `docker ps` and `systemctl`.

<img src="docs/mobile.webp" alt="VPS manager on a phone" width="300">

## How it is put together

```
browser -> Cloudflare Access -> Cloudflare Tunnel -> app (Express) -> SSH -> servers
```

| Folder | Contents |
|---|---|
| `app/server/` | Express 5 API, WebSocket terminal, SSH and SFTP (`ssh2`), parsers for the command output |
| `app/src/` | React 19 interface with xterm.js |
| `app/public/demo/` | Simulated servers for the public demo |
| `hub/` | Docker Compose file: the app and `cloudflared` |

## Security

This app can open a shell on every server it knows, so access is strict:

- No port is published on the host. Only the tunnel can reach the app.
- The app verifies the Cloudflare Access token itself on every API call and terminal connection. There is no switch to turn this off.
- Requests from other origins are refused, including sibling subdomains.
- Container and service names are checked against an allowlist pattern before they reach a command line.
- A server can be pinned to its host key with `hostKey`. **Without it the app accepts any host key**, so leave it out only on a private network such as Tailscale.
- The demo is a static build whose content security policy blocks all network requests.

## Run it locally

Requires Node.js 22.

```bash
cd app
npm install
npm run dev:mock   # the interface on sample data, no SSH needed
npm test
```

## Deploy

You need Docker, a domain on Cloudflare, a tunnel, and an Access application that covers the hostname.

```bash
cd hub
cp .env.example .env                      # team name, Access audience tag, tunnel token
mkdir -p secrets && chmod 700 secrets
cp servers.example.json secrets/servers.json
ssh-keygen -t ed25519 -N "" -f secrets/ssh_key
docker compose up -d --build
```

1. Point the tunnel's hostname at `http://app:8080`.
2. To open the demo to everyone, add a second Access application for the `/demo` path with a Bypass policy.
3. Add `secrets/ssh_key.pub` to `~/.ssh/authorized_keys` on each server, for a user in the `docker` group. Service control and service logs also need passwordless `sudo`.
4. List the servers in `secrets/servers.json` and run `docker compose restart app`.

To get the value for `hostKey`:

```bash
ssh-keyscan -p PORT HOST | ssh-keygen -lf -
```

#!/bin/bash
# The IPv4 relay for bring-your-own-domain (see router/src/relay.js).
#
# Runs once on a new Oracle Cloud "Always Free" server (Ubuntu): paste this whole file into
# Create compute instance -> Show advanced options -> Management -> Initialization script, or run it with sudo.
# It installs Caddy, opens ports 80 and 443 in the server's own firewall, and makes Caddy:
#   - get each domain's HTTPS certificate from Let's Encrypt the first time it is visited, but only after the
#     router says yes (GET /~relay/allow?domain=..., which checks the domain's A record points here);
#   - pass every request (pages, chat, Wisp WebSockets) on to the router at byod.moderncentral.net, saying which
#     domain it was for and who the visitor is. The router believes that only from this server's address.
# Oracle's own firewall (the subnet's security list) must also let TCP 80 and 443 in from 0.0.0.0/0.
# After it runs: put this server's public IPv4 address in RELAY_IPS (router/src/relay.js) and push.
set -euo pipefail

apt-get update
apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' -o /etc/apt/sources.list.d/caddy-stable.list
apt-get update
apt-get install -y caddy

# Oracle's Ubuntu images turn away everything but SSH in iptables; let the web in, and keep it after a restart.
for port in 443 80; do
  iptables -C INPUT -p tcp --dport "$port" -m state --state NEW -j ACCEPT 2>/dev/null ||
    iptables -I INPUT 1 -p tcp --dport "$port" -m state --state NEW -j ACCEPT
done
if command -v netfilter-persistent >/dev/null; then netfilter-persistent save; fi

cat > /etc/caddy/Caddyfile <<'CADDY'
{
    # Browsers send no name (SNI) when opening an IP address, and Oracle's network hides the public IP from the
    # server, so tell Caddy which certificate those connections are for.
    default_sni __RELAY_IP__
    on_demand_tls {
        ask https://byod.moderncentral.net/~relay/allow
    }
}

https:// {
    tls {
        on_demand
    }
    reverse_proxy https://byod.moderncentral.net {
        header_up Host byod.moderncentral.net
        header_up X-Lumen-Relay-Host {host}
        header_up X-Lumen-Visitor {remote_host}
    }
}

# Lumen on this server's own IP address too: Let's Encrypt gives IP addresses only short-lived (~6 day) certificates,
# which Caddy renews by itself.
__RELAY_IP__ {
    tls {
        issuer acme {
            profile shortlived
        }
    }
    reverse_proxy https://byod.moderncentral.net {
        header_up Host byod.moderncentral.net
        header_up X-Lumen-Relay-Host {host}
        header_up X-Lumen-Visitor {remote_host}
    }
}

http:// {
    # Opened by its bare IP address (there is no HTTPS certificate for that): say what this server is for.
    @bareip expression `{host}.matches("^[0-9.]+$") || {host}.startsWith("[")`
    handle @bareip {
        header Content-Type "text/html; charset=utf-8"
        header Cache-Control "no-store"
        respond <<HTML
<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Lumen relay</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #1e1f22; color: #dbdee1;
    font: 16px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 34rem; margin: 24px; padding: 28px 32px; background: #2b2d31; border-radius: 12px; }
  h1 { margin: 0 0 8px; font-size: 1.35rem; color: #fff; }
  ol { padding-left: 1.3rem; }
  li { margin: 6px 0; }
  code { background: #1e1f22; padding: 2px 6px; border-radius: 4px; color: #fff; }
  .muted { color: #949ba4; font-size: 0.9rem; }
</style></head>
<body><main>
  <h1>This is the Lumen relay</h1>
  <p>This address is for using Lumen on your own domain. There is nothing to open here by IP.</p>
  <ol>
    <li>In your domain's DNS settings, add an <b>A record</b> for your domain or a subdomain, pointing at <code>{host}</code>.</li>
    <li>Wait a minute or two for it to update.</li>
    <li>Open <code>https://your-domain</code>. The first visit gets an HTTPS certificate, so it can take a few seconds.</li>
  </ol>
  <p class="muted">If you use Cloudflare for DNS, set the record to "DNS only" (grey cloud).</p>
</main></body></html>
HTML 200
    }
    handle {
        redir https://{host}{uri} permanent
    }
}
CADDY
# This server's public IPv4 address (Oracle gives it no other way to see it from inside).
RELAY_IP=$(curl -4 -fsS --max-time 10 https://checkip.amazonaws.com | tr -d '[:space:]')
sed -i "s/__RELAY_IP__/${RELAY_IP}/g" /etc/caddy/Caddyfile

systemctl enable caddy
systemctl restart caddy
echo "relay ready"

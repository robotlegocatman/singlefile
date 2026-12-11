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
# After it runs: point byod4.moderncentral.net (DNS only, not proxied) at this server's public IPv4 address.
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

http:// {
	redir https://{host}{uri} permanent
}
CADDY

systemctl enable caddy
systemctl restart caddy
echo "relay ready"

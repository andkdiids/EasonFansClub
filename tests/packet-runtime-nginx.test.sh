#!/usr/bin/env bash
set -euo pipefail
root="$(pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
for dir in client proxy fastcgi uwsgi scgi; do mkdir -p "$tmp/$dir"; done
cat > "$tmp/nginx.conf" <<CONF
pid $tmp/nginx.pid;
error_log stderr;
events {}
http {
  access_log off;
  client_body_temp_path $tmp/client;
  proxy_temp_path $tmp/proxy;
  fastcgi_temp_path $tmp/fastcgi;
  uwsgi_temp_path $tmp/uwsgi;
  scgi_temp_path $tmp/scgi;
  include $root/deploy/nginx/ecfc-packet-http-zones.conf.example;
  server {
    listen 127.0.0.1:33392;
    include $root/deploy/nginx/ecfc-packet-http-location.conf.example;
  }
}
CONF
nginx -t -c "$tmp/nginx.conf" -p "$tmp/"

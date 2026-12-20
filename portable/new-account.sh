#!/bin/sh
# new-account.sh a|b [name]: a new account on that server of the rig, as JSON
# with the URL a client on this machine reaches the server at.
set -e
case "$1" in a) port=3080 ;; b) port=3081 ;; *) echo "usage: $0 a|b [name]" >&2; exit 1 ;; esac
docker exec -e NAME="$2" "masto-portable-$1-web-1" bin/rails runner portable/new-account.rb 2>/dev/null |
  sed -n "s|^{|{\"server\":\"http://localhost:$port\",|p"

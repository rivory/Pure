#!/usr/bin/env bash
# Starts a throwaway OpenSSH server in Docker, to try or test connecting through
# an SSH tunnel. Never use it for anything else: its password is in this file.
#
#   scripts/ssh-test-server.sh [docker network] [port] [public key file]
#
# The databases on that Docker network are reachable from it by container name
# (by address on the default network, "bridge"). It listens on 127.0.0.1 only.
# User: tunnel, password: tunnel-password. Stop it with:
#   docker rm -f puresql-ssh-test
set -euo pipefail

network="${1:-bridge}"
port="${2:-2222}"
key=""
if [ -n "${3:-}" ]; then
  key="$(cat "$3")"
fi

docker run -d --name puresql-ssh-test \
  --network "$network" -p "127.0.0.1:$port:22" -e PUBLIC_KEY="$key" \
  alpine:3.22 sh -c '
    set -e
    apk add --no-cache openssh-server >/dev/null
    ssh-keygen -A >/dev/null
    adduser -D tunnel
    echo "tunnel:tunnel-password" | chpasswd 2>/dev/null
    mkdir -p /home/tunnel/.ssh
    echo "$PUBLIC_KEY" > /home/tunnel/.ssh/authorized_keys
    chown -R tunnel /home/tunnel/.ssh
    chmod 700 /home/tunnel/.ssh
    chmod 600 /home/tunnel/.ssh/authorized_keys
    exec /usr/sbin/sshd -D -e -o AllowTcpForwarding=yes -o PasswordAuthentication=yes
  ' >/dev/null

for _ in $(seq 60); do
  if docker logs puresql-ssh-test 2>&1 | grep -q "Server listening"; then
    echo "Listening on 127.0.0.1:$port. Fingerprints of its keys:"
    docker exec puresql-ssh-test sh -c 'for k in /etc/ssh/ssh_host_*_key.pub; do ssh-keygen -lf "$k"; done'
    exit 0
  fi
  sleep 1
done
echo "The SSH server did not start:" >&2
docker logs puresql-ssh-test >&2
exit 1

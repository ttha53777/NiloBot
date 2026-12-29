#!/bin/sh
# Starts Hermes only once NiloBot's worker answers. Hermes looks for its tools when it starts, and
# without them it would answer from files alone (ADR-0012).
# The door always accepts a connection, so only an HTTP answer counts, whatever it says.
until curl -s -o /dev/null -m 5 http://nilobot:8651/mcp; do
  [ "$told" ] || echo "Waiting for NiloBot's worker. Start it with: pnpm worker"
  told=yes
  sleep 2
done

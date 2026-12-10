#!/bin/sh
# The local HTTP adapter and the tunnel daemon share a fresh process-only token.
set -eu
cd "$(dirname "$0")/.."
: "${CONTROL_PLANE_API_KEY:?Set the restricted tunnel runtime credential locally}"
: "${FOLLOW_THROUGH_TUNNEL:?Set the workspace-associated tunnel ID}"
: "${TUNNEL_CLIENT:=tunnel-client}"
: "${FOLLOW_THROUGH_PORT:=38492}"
: "${FOLLOW_THROUGH_HEALTH_PORT:=38493}"
export FOLLOW_THROUGH_PORT
export FOLLOW_THROUGH_TOKEN="$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))")"
export FOLLOW_THROUGH_AUTH="Bearer $FOLLOW_THROUGH_TOKEN"
(unset CONTROL_PLANE_API_KEY FOLLOW_THROUGH_AUTH; exec node --watch-path=dist/server.cjs dist/server.cjs --http) &
adapter_pid=$!
cleanup() { kill "$adapter_pid" 2>/dev/null || true; }
trap cleanup EXIT
trap 'exit 130' INT TERM
# Prove our process owns the adapter before accepting tunnel traffic.
node --input-type=module <<'JS'
import {setTimeout as delay} from 'node:timers/promises';
for(let attempt=0;attempt<25;attempt++){
  try{
    const res=await fetch('http://127.0.0.1:'+process.env.FOLLOW_THROUGH_PORT+'/mcp',{method:'POST',headers:{Authorization:process.env.FOLLOW_THROUGH_AUTH,Accept:'application/json, text/event-stream','Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'private-launcher',version:'1'}}})});
    if((await res.json()).result?.serverInfo.name==='extrabrain-meetings') process.exit(0);
  }catch{}
  await delay(150);
}
process.exit(1);
JS
"$TUNNEL_CLIENT" run --control-plane.tunnel-id "$FOLLOW_THROUGH_TUNNEL" \
  --mcp.server-url "url=http://127.0.0.1:$FOLLOW_THROUGH_PORT/mcp" \
  --mcp.extra-headers 'Authorization: env:FOLLOW_THROUGH_AUTH' \
  --mcp.discovery-extra-headers 'Authorization: env:FOLLOW_THROUGH_AUTH' \
  --mcp.oauth-discovery disabled --health.listen-addr "127.0.0.1:$FOLLOW_THROUGH_HEALTH_PORT"

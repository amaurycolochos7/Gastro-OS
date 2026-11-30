#!/bin/sh
set -e

# Copia del entrypoint oficial de Supabase self-hosted (docker/volumes/realtime).
# Realtime corre sobre la VM de Erlang y usa una "cookie" como secreto entre nodos.
# Con un solo nodo nunca se comparte, así que si RELEASE_COOKIE no está definida
# se genera una aleatoria al arrancar.
if [ -z "${RELEASE_COOKIE:-}" ]; then
  RELEASE_COOKIE="$(openssl rand -hex 28)"
  export RELEASE_COOKIE
  echo "RELEASE_COOKIE not set; generated an ephemeral Erlang cookie for this node."
fi

# Sigue con el entrypoint y el comando originales de la imagen.
exec /usr/bin/tini -s -g -- /app/run.sh "$@"

#!/usr/bin/env bash
# Secreto del registro npm de Forgejo para la imagen: `@fodaveg/bugsink-reporter` es un paquete privado y el
# `npm ci` de deploy/Dockerfile lo recibe como secreto de BuildKit `forgejo_npmrc`. Lo `source`a
# deploy/lib/deploy-registro.sh; aquí solo se localiza y se comprueba el fichero, nunca se imprime su valor.
#
# El fichero lleva SOLO la línea `//git.dualhand.com/api/packages/fodaveg/npm/:_authToken=<token>` (un token de
# solo lectura de paquetes), es del usuario que publica y está en modo 400 o 600. Es la misma comprobación que
# hace hebra-server (`requiere_secreto_npm` de su deploy/corte/lib.sh); los dos repos no comparten código, así
# que la forma es la misma pero el dueño aquí es quien publica (allí es root, en el servidor).

FORGEJO_NPMRC_FILE="${FORGEJO_NPMRC_FILE:-$HOME/.config/hebra-mcp/forgejo.npmrc}"
FORGEJO_NPMRC_LINE='^//git\.dualhand\.com/api/packages/fodaveg/npm/:_authToken=.+'

# forgejo_npmrc_stat <fichero>: imprime "<modo> <uid del dueño>" (stat de GNU o de BSD); falla si stat falla.
forgejo_npmrc_stat() {
  stat -c '%a %u' "$1" 2>/dev/null || stat -f '%Lp %u' "$1" 2>/dev/null
}

# deploy_require_forgejo_npmrc: para (código 1, con el motivo) si falta algo para pasar el secreto a la build.
deploy_require_forgejo_npmrc() {
  local file="$FORGEJO_NPMRC_FILE" info mode owner
  case "$file" in
    *,*)
      # BuildKit lee `src=` como una lista de campos separados por comas: una coma colaría campos extra.
      echo "ERROR: la ruta del secreto npm no puede llevar comas ($file): BuildKit la leería como campos extra." >&2
      return 1
      ;;
  esac
  [ -f "$file" ] || {
    echo "ERROR: falta $file (el token de lectura del registro npm de Forgejo; deploy/README-deploy.md, «Paquete privado»; FORGEJO_NPMRC_FILE lo cambia)." >&2
    return 1
  }
  info="$(forgejo_npmrc_stat "$file")" || {
    echo "ERROR: no se pudo leer el modo y el dueño de $file (stat falló)." >&2
    return 1
  }
  mode="${info% *}"
  owner="${info#* }"
  [ "$owner" = "$(id -u)" ] || {
    echo "ERROR: $file es del uid $owner; tiene que ser de quien publica (uid $(id -u))." >&2
    return 1
  }
  case "$mode" in
    400 | 600) ;;
    *)
      echo "ERROR: $file está en modo $mode; tiene que ser 400 o 600." >&2
      return 1
      ;;
  esac
  grep -qE "$FORGEJO_NPMRC_LINE" "$file" || {
    echo "ERROR: $file no tiene la línea //git.dualhand.com/api/packages/fodaveg/npm/:_authToken=<token>." >&2
    return 1
  }
}

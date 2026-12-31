#!/usr/bin/env bash
# smoke.sh postgres|mariadb|spoolman|lldap|restic IMAGE   The image takes the makers' own image's place on the same volume, with what was
# written there, and has the program's release that upstream.env names.
# SPDX-License-Identifier: AGPL-3.0-or-later
set -euo pipefail
what="${1:?postgres, mariadb, spoolman, lldap or restic}"
image="${2:?image}"
here="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck disable=SC1091
. "$here/upstream.env"
theirs="${THEIRS:-$(sed -n 's/^FROM \([^ ]*@sha256:[0-9a-f]*\)$/\1/p' "$here/$what/Dockerfile")}"
name="outside-smoke-$$"
trap 'docker rm -f "$name" > /dev/null 2>&1 || true; docker volume rm "$name" > /dev/null 2>&1 || true' EXIT
docker volume create "$name" > /dev/null

fail() { echo "$what: $1" >&2; docker logs --tail 40 "$name" >&2 || true; exit 1; }
until_ok() { for _ in $(seq 60); do if "$@" > /dev/null 2>&1; then return 0; fi; sleep 1; done; fail "no answer to: $*"; }
stop() { docker stop -t 60 "$name" > /dev/null; docker rm "$name" > /dev/null; }

case "$what" in
  postgres)
    start() { docker run -d --name "$name" -e POSTGRES_PASSWORD=smoke -v "$name:/var/lib/postgresql/data" "$1" > /dev/null
              until_ok docker exec "$name" psql -h 127.0.0.1 -U postgres -c 'select 1'; }
    ask() { docker exec "$name" psql -U postgres -Atc "$1"; }
    start "$theirs"
    ask "create table t (id int primary key, word text); insert into t select n, 'w' || n from generate_series(1, 1000) n;
         create index on t (word)" > /dev/null
    before="$(ask "select md5(string_agg(word, ',' order by word)) from t")"
    stop
    start "$image"
    [ "$(ask "select md5(string_agg(word, ',' order by word)) from t")" = "$before" ] || fail "the data is not the same"
    [ "$(ask 'show server_version')" = "$POSTGRES_VERSION" ] || fail "not PostgreSQL $POSTGRES_VERSION"
    [ "$(docker exec "$name" stat -c %U /proc/1)" = postgres ] || fail "the server runs as root"
    # The installer's backups use the image's own programs.
    docker exec "$name" sh -c 'pg_dump -U postgres -Fc postgres | pg_restore -l' | grep -q 'TABLE public t' || fail "no dump"
    ;;
  mariadb)
    start() { docker run -d --name "$name" -e MARIADB_ROOT_PASSWORD=smoke -v "$name:/var/lib/mysql" "$1" > /dev/null
              until_ok docker exec "$name" mariadb -h127.0.0.1 -uroot -psmoke -e 'select 1'; }
    ask() { docker exec "$name" mariadb -uroot -psmoke -N -e "$1"; }
    start "$theirs"
    ask "create database d; create table d.t (id int primary key, word varchar(20)); insert into d.t values (1, 'kept')"
    stop
    start "$image"
    [ "$(ask 'select word from d.t')" = kept ] || fail "the data is not the same"
    ask 'select version()' | grep -q "^$MARIADB_VERSION-" || fail "not MariaDB $MARIADB_VERSION"
    [ "$(docker exec "$name" stat -c %U /proc/1)" = mysql ] || fail "the server runs as root"
    ;;
  spoolman)
    api() { docker exec "$name" python -c 'import sys, urllib.request as u
r = u.Request("http://127.0.0.1:8000/api/v1/" + sys.argv[1], sys.argv[2].encode() if len(sys.argv) > 2 else None, {"content-type": "application/json"})
print(u.urlopen(r, timeout=5).read().decode())' "$@"; }
    start() { docker run -d --name "$name" -v "$name:/home/app/.local/share/spoolman" "$1" > /dev/null; until_ok api health; }
    start "$theirs"
    api vendor '{"name": "kept"}' > /dev/null
    stop
    start "$image"
    api vendor | grep -q '"kept"' || fail "the data is not the same"
    api info | grep -q "\"$SPOOLMAN_VERSION\"" || fail "not Spoolman $SPOOLMAN_VERSION"
    [ "$(docker exec "$name" stat -c %U /proc/1)" = app ] || fail "it runs as root"
    ;;
  lldap)
    start() { docker run -d --name "$name" -e LLDAP_JWT_SECRET=smoke-smoke-smoke -e LLDAP_KEY_SEED=smoke \
                -e LLDAP_LDAP_USER_PASS=smoke-smoke -v "$name:/data" "$1" > /dev/null
              until_ok docker exec "$name" /app/lldap healthcheck --config-file /data/lldap_config.toml; }
    signin() { docker exec "$name" curl -fsS -H 'content-type: application/json' \
                 -d '{"username": "admin", "password": "smoke-smoke"}' http://127.0.0.1:17170/auth/simple/login; }
    start "$theirs"
    signin | grep -q token || fail "the makers' own image lets nobody in"
    stop
    start "$image"
    signin | grep -q token || fail "the account is not the same"
    docker exec "$name" /app/lldap --version | grep -q "$LLDAP_VERSION" || fail "not LLDAP $LLDAP_VERSION"
    [ "$(docker exec "$name" id -un)" = lldap ] || fail "it runs as root"
    ;;
  restic)
    r() { docker run --rm --network none -v "$name:/v" -e RESTIC_PASSWORD=smoke -e RESTIC_REPOSITORY=/v/copies --entrypoint sh "$1" -ec "$2"; }
    r "$theirs" 'mkdir -p /v/library/a; head -c 9000000 /dev/urandom > /v/library/a/big.stl; echo kept > "/v/library/a name.3mf"
                 cd /v/library && find . -type f -exec sha256sum {} + | sort > /v/before
                 restic init > /dev/null; restic backup -q /v/library'
    r "$image" 'restic version | grep -q "^restic '"$RESTIC_VERSION"' "' || fail "not restic $RESTIC_VERSION"
    r "$image" 'restic check -q --read-data; restic restore -q latest --target /tmp/back; cd /tmp/back/v/library
                find . -type f -exec sha256sum {} + | sort | cmp - /v/before' || fail "the files are not the same"
    r "$image" 'echo new > /v/library/new.gcode; restic backup -q /v/library; restic forget -q --keep-last 1 --prune' || fail "no new copy"
    r "$theirs" 'restic check -q --read-data; restic dump latest /v/library/new.gcode | grep -q new' || fail "the makers' own image cannot read it"
    ;;
  *) echo "no test for $what" >&2; exit 2 ;;
esac
echo "$what: takes the place of $theirs"

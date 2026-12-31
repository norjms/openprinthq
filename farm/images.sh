#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Prints the images of OpenPrintHQ's current version, one NAME=image line each, for the .env of docker-compose.single.yml:
#
#   sh images.sh >> .env
#
# They are the ones the OpenPrintHQ installer pins, by digest, so the farm's parts always fit each other. Give a version
# to get that one's: sh images.sh v2026.12.29-266. To update later, take the old lines out of .env and run it again.
set -eu
url="https://raw.githubusercontent.com/norjms/openprinthq-installer/${1:-main}/backend/manager/components.py"
pins=$(curl -fsSL "$url") || { echo "images.sh: could not read $url" >&2; exit 1; }
orca=$(printf '%s\n' "$pins" | sed -n 's/^ORCASLICER_VERSION = "\([^"]*\)".*/\1/p')
for name in OPHQ_ROUTER_IMAGE OPHQ_WEB_IMAGE OPHQ_CONTROL_PLANE_IMAGE OPHQ_ENGINE_IMAGE OPHQ_SLICER_IMAGE \
            SPOOLMAN_IMAGE GO2RTC_IMAGE; do
  image=$(printf '%s\n' "$pins" | sed -n "s/^$name = f\{0,1\}\"\([^\"]*\)\".*/\1/p" | sed "s/{ORCASLICER_VERSION}/$orca/")
  [ -n "$image" ] || { echo "images.sh: $name is not in $url" >&2; exit 1; }
  case $name in OPHQ_*) ;; *) name="OPHQ_$name" ;; esac
  echo "$name=$image"
done

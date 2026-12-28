# OpenSCAD behind one small HTTP route, for the hub's adjustable models. OpenSCAD is Debian's package, a program of its own.

# BOSL2 (BSD-2-Clause), the library many adjustable models are written with, from its release's commit.
FROM debian:trixie-slim AS library
ARG BOSL2_COMMIT=e3d33174a6c971cccd78fd3d7913c18387b89a43
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git
WORKDIR /src
RUN git init -q . \
 && git remote add origin https://github.com/BelfrySCAD/BOSL2.git \
 && git fetch -q --depth 1 origin "$BOSL2_COMMIT" \
 && git checkout -q FETCH_HEAD \
 && mkdir -p /out/BOSL2 && cp ./*.scad LICENSE /out/BOSL2/

FROM debian:trixie-slim
# The system's own updates. A new date here is what brings newer ones in: the scan for known vulnerabilities says when.
ARG OS_UPDATES=2026-12-28
RUN apt-get update && apt-get upgrade -y \
 && apt-get install -y --no-install-recommends openscad openscad-mcad fonts-dejavu-core fonts-liberation python3-minimal python3 \
 && rm -rf /var/lib/apt/lists/*
COPY --from=library /out/BOSL2 /usr/share/openscad/libraries/BOSL2
COPY server.py /app/server.py
LABEL org.opencontainers.image.title="OpenPrintHQ OpenSCAD" \
      org.opencontainers.image.source="https://github.com/norjms/openprinthq" \
      org.opencontainers.image.licenses="GPL-2.0-or-later"
USER 65534:65534
ENV PYTHONUNBUFFERED=1
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s CMD ["python3", "-c", "import urllib.request as u; u.urlopen('http://127.0.0.1:8000/', timeout=4)"]
CMD ["python3", "/app/server.py"]

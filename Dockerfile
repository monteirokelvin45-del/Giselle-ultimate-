# Build the mobile cockpit independently; only compiled static assets enter runtime.
FROM node:22-bookworm-slim AS frontend-build
WORKDIR /frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Hugging Face Spaces runtime: Ubuntu 22.04, one public port (7860).
FROM ubuntu:22.04

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    DISPLAY=:99 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    PORT=7860 \
    PATH=/opt/venv/bin:$PATH

# Ubuntu 22.04 ships Python 3.10; deadsnakes provides the requested Python 3.11.
# libatomic1 is required by the Node binary bundled inside the Playwright wheel:
# without it, `python -m playwright install --with-deps` dies with exit 127
# ("libatomic.so.1: cannot open shared object file") before it can install the
# browser libraries it would otherwise fetch for us.
RUN apt-get update \
    && apt-get install -y --no-install-recommends software-properties-common ca-certificates gnupg \
    && add-apt-repository -y ppa:deadsnakes/ppa \
    && apt-get update \
    && apt-get install -y --no-install-recommends \
        python3.11 python3.11-venv python3.11-dev \
        nginx supervisor xvfb fluxbox x11vnc novnc python3-websockify \
        fonts-liberation fonts-noto-color-emoji \
        libatomic1 \
        libnss3 libxss1 libasound2 libatk-bridge2.0-0 libgtk-3-0 \
        libgbm1 libxshmfence1 libxrandr2 libxdamage1 libxcomposite1 \
        libxfixes3 libxext6 libx11-6 libxcb1 libxkbcommon0 \
    && python3.11 -m venv /opt/venv \
    && mkdir -p /run/nginx /var/log/supervisor /usr/share/nginx/html/cockpit /ms-playwright \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt ./requirements.txt
# Split into separate instructions so a failing layer names itself in the
# build log instead of surfacing a bare "exit code: 127" for the whole chain.
RUN python -m pip install --upgrade pip \
    && python -m pip install -r requirements.txt

# --with-deps needs apt lists, so update in this same layer; the lists are
# removed here too, otherwise the cleanup would land in a later layer and
# would not reclaim any space.
RUN apt-get update \
    && python -m playwright install --with-deps chromium \
    && rm -rf /var/lib/apt/lists/*

COPY server_core.py browser_engine.py browser_api.py ./
COPY entrypoint.sh /usr/local/bin/giselle-entrypoint
COPY cockpit.html /usr/share/nginx/html/cockpit.html
COPY nginx.conf /etc/nginx/nginx.conf
COPY supervisord.conf /etc/supervisor/conf.d/giselle.conf
COPY --from=frontend-build /frontend/dist/ /usr/share/nginx/html/cockpit/

RUN chmod 0755 /usr/local/bin/giselle-entrypoint \
    && chmod 0644 /etc/nginx/nginx.conf /etc/supervisor/conf.d/giselle.conf

EXPOSE 7860

HEALTHCHECK --interval=30s --timeout=5s --start-period=45s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:7860/readyz', timeout=3)" || exit 1

ENTRYPOINT ["/usr/local/bin/giselle-entrypoint"]

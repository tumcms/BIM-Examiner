FROM node:18-bookworm-slim AS nodebase

FROM python:3.11-slim

WORKDIR /app

# ---------- System dependencies ----------
RUN apt-get update && \
    apt-get install -y --no-install-recommends ca-certificates findutils && \
    rm -rf /var/lib/apt/lists/*

# ---------- Copy Node.js 18 + npm ----------
COPY --from=nodebase /usr/local/bin/node /usr/local/bin/node
COPY --from=nodebase /usr/local/lib/node_modules /usr/local/lib/node_modules

# Recreate npm/npx symlinks correctly
RUN ln -sf ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm && \
    ln -sf ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx && \
    node -v && \
    npm -v && \
    npx -v

ENV PATH="/usr/local/bin:${PATH}"

# ---------- Install xeokit-convert locally with pinned loaders.gl ----------
RUN mkdir -p /opt/xeokit-convert && \
    cd /opt/xeokit-convert && \
    printf '{\n\
  "name": "xeokit-convert-runtime",\n\
  "version": "1.0.0",\n\
  "private": true,\n\
  "type": "module",\n\
  "overrides": {\n\
    "@loaders.gl/polyfills": "4.3.4"\n\
  },\n\
  "dependencies": {\n\
    "@xeokit/xeokit-convert": "1.3.1",\n\
    "web-ifc": "0.0.70"\n\
  }\n\
}\n' > package.json && \
    npm install && \
    npm list "@loaders.gl/polyfills" && \
    printf '#!/bin/sh\nnode --max-old-space-size=4096 /opt/xeokit-convert/node_modules/@xeokit/xeokit-convert/convert2xkt.js "$@"\n' > /usr/local/bin/convert2xkt && \
    chmod +x /usr/local/bin/convert2xkt && \
    printf '#!/bin/sh\nnode --max-old-space-size=4096 /opt/xeokit-convert/node_modules/@xeokit/xeokit-convert/convert2xkt.js "$@"\n' > /usr/local/bin/xeokit-convert && \
    chmod +x /usr/local/bin/xeokit-convert && \
    which convert2xkt && \
    which xeokit-convert

# ---------- Python backend ----------
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY alembic.ini .
COPY alembic ./alembic
COPY app ./app
COPY scripts ./scripts

EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]

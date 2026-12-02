FROM node:24-bookworm-slim AS web
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html vite.config.mjs ./
COPY web ./web
COPY public ./public
RUN npm run build

FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libgomp1 ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch==2.9.1 \
    && pip install --no-cache-dir -r requirements.txt
COPY server ./server
COPY --from=web /app/dist ./dist
RUN useradd --create-home --uid 10001 valley && mkdir /data /models && chown valley:valley /data /models
ENV VALLEY_DATA=/data HF_HOME=/models PYTHONUNBUFFERED=1
USER valley
EXPOSE 4386
CMD ["python","-m","uvicorn","server.app:app","--host","0.0.0.0","--port","4386","--no-access-log"]

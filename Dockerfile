FROM node:20-slim

RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
RUN git config --global url."https://github.com/".insteadOf "git+ssh://git@github.com/" && \
    git config --global url."https://github.com/".insteadOf "ssh://git@github.com/"

WORKDIR /app

COPY package.json .
RUN npm install --omit=dev

COPY deezer-qobuz-bot.js .

RUN mkdir -p /app/auth_baileys

CMD ["node", "deezer-qobuz-bot.js"]
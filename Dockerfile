FROM node:20-slim

RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json .
RUN npm install --omit=dev

COPY deezer-qobuz-bot.js .

CMD ["node", "deezer-qobuz-bot.js"]
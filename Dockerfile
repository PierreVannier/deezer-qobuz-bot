FROM node:20-slim

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install --omit=dev

COPY deezer-qobuz-bot.js .

RUN mkdir -p /app/auth_baileys

EXPOSE 8000

CMD ["node", "deezer-qobuz-bot.js"]

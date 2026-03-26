FROM node:20-slim

WORKDIR /app

COPY package.json .
RUN npm install --production

COPY deezer-qobuz-bot.js .

CMD ["node", "deezer-qobuz-bot.js"]

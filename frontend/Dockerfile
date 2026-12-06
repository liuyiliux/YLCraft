FROM node:24-alpine

WORKDIR /app

ENV npm_config_registry=https://registry.npmmirror.com

COPY package.json package-lock.json* ./
RUN npm install

COPY . .

EXPOSE 3000

CMD ["npm", "run", "dev"]

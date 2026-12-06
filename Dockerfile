FROM node:22-slim
WORKDIR /app
COPY package.json order.js png.js ./
CMD ["node", "order.js", "/frames"]

FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
# Generated payslips and reports are written here by the non-root user
RUN mkdir -p storage && chown node:node storage
USER node
CMD ["node", "src/server.js"]

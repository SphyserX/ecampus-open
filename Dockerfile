FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npx vite build

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data HOST=0.0.0.0 PORT=3000
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY core ./core
COPY server ./server
COPY node ./node
COPY certs ./certs
COPY --from=build /app/web/dist ./web/dist
# Fichiers lisibles par l'utilisateur node, quels que soient les droits du clone (umask strict, archive extraite sous un autre compte)
RUN chmod -R a+rX /app
# /data appartient à l'utilisateur node avant d'être déclaré volume, sinon la base n'y serait pas inscriptible
RUN mkdir -p /data && chown node:node /data
VOLUME /data
EXPOSE 3000
USER node
CMD ["node", "node/index.mjs"]

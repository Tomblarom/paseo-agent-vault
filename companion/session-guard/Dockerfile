FROM node:24.21.0-alpine@sha256:ebfe2f90462722a7a4de65e91990e97fe0d401c70e0e762c5b53302f905ec1c1
WORKDIR /app
COPY guard.mjs .
RUN mkdir /state && chown node:node /state
USER node
ENTRYPOINT ["node", "/app/guard.mjs"]

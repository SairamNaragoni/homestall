FROM node:24-alpine
COPY server.js /server.js
RUN mkdir /data && chown node:node /data
USER node
CMD ["node", "/server.js"]

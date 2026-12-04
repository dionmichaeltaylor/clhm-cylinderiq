FROM node:24-bookworm-slim
WORKDIR /srv/cylinderiq
COPY --chown=node:node backend/ backend/
ENV NODE_ENV=production CYLINDERIQ_MODE=lookup CYLINDERIQ_BIND=0.0.0.0 PORT=8080
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=4s --start-period=5s --retries=3 CMD ["node","-e","fetch('http://127.0.0.1:8080/health',{signal:AbortSignal.timeout(3000)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node","backend/server.mjs"]

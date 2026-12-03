FROM node:24-bookworm-slim

WORKDIR /app/minigames
ENV NODE_ENV=production
ENV PORT=8080

COPY minigames/package.json minigames/package-lock.json ./
RUN npm ci --omit=dev

COPY --chown=node:node minigames/*.mjs ./
COPY --chown=node:node minigames/difficulty.ts minigames/memoryRules.ts minigames/memoryWardrobe.ts ./
COPY --chown=node:node minigames/pettingRules.ts ./
COPY --chown=node:node assets/wardrobe/catalog.json /app/assets/wardrobe/catalog.json
COPY --chown=node:node functions/src/partnershipAccess.ts functions/src/petCare.ts functions/src/petSpecies.ts functions/src/petWallet.ts functions/src/petWardrobe.ts functions/src/petFurPalettes.json /app/functions/src/
COPY --chown=node:node functions/src/minigameInvite.ts /app/functions/src/

USER node
EXPOSE 8080
CMD ["node", "--import", "tsx", "server.mjs"]

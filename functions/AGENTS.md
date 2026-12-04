# Firebase Functions

- Start at `src/index.ts` and the Hosting rewrite in `../firebase.json`. Follow the existing handler to the mutation or query owner. Check the client bridge and Nuxt development path before changing request or response shapes.
- Verify ID token, App Check and membership at the existing boundary. Firestore rules do not protect Admin SDK calls. Preserve authorization before writes and transaction correctness under retry.
- Build with `npm run build` from this directory. Use scripts or emulator fixtures only after confirming emulator targets. Keep service-account operations, real migrations and deployments out of local verification.

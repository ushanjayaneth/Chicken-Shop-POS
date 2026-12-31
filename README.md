# Mr. Chicken House POS

Retail and wholesale counter sales and a separate Coconut workspace for Mr. Chicken House, No. 97 Kalawewa Road, Damunumulla, Galewela. Telephone 077 4903964 or 072 1723349.

## Open a workspace

Open the Shop POS and enter the Shop PIN. Use **Coconut workspace** to switch to coconut operations and enter the Coconut PIN. Each workspace has its own sign-in and device storage. Sign in online once on each device to prepare offline access.

The Shop POS includes weighed sales in grams or kilograms, value-to-weight entry, retail and wholesale rates, receipts, inventory, purchases, customer loans and repayments, and staff records.

The Coconut Retail Workspace includes sales and returns, held bills, product photos, stock and wastage, purchases and supplier payments, customer loans and repayments, cash drawer, accounting, attendance, husking wages and payroll. Changes are saved to this device and sync to Firebase after reconnecting. A conflict keeps the entries pending and shows the reason. Use **Export pending entries** to save a copy for review.

In **Coconut → Settings → Workspace identity**, choose a workspace name, logo and app icon, then select **Save changes**. These three fields are visible before sign-in. Connect to the internet to sync them and product photos across devices.

## Owner handover

The live Shop and Coconut workspaces start with empty business records after the reset. Each workspace keeps its PIN. Old device queues belong to the previous workspace and cannot upload to the new one.

Keep the identifiers in `shared/chicken-live-generation.ts` stable across deployments. No cloud deletion runs at startup. A device retires only its old workspace caches when it receives the update.

Use **Open demo** to open the same Shop or Coconut interface with sample stock and no PIN. Each demo uses its own browser database, drafts, and preferences. Demo mode disables cloud connections and live backup imports.

## Run locally

Use Node.js 24.14 or newer. Configure server-only settings in an ignored .env file using .env.example as a guide.

    npm ci
    npm run build
    npm start

Open http://127.0.0.1:4176/ when PORT is 4176. The default server port is 3001. The static preview can be opened at http://localhost:4175/ and supports independent device data.

## Deploy

The Vercel build serves both pages and the authenticated Firebase endpoints. Set FIREBASE_DATABASE_URL, FIREBASE_SERVICE_ACCOUNT_JSON, CLOUD_SESSION_SECRET, CLOUD_POS_PIN_HASH, and COCONUT_POS_PIN_HASH as server environment variables. Use CLOUD_TENANT_ID=chicken-shop. Set CLOUD_IMPORT_CHICKEN_LEGACY=true only for the existing Chicken Shop Firebase project. The two PIN hashes must correspond to different PINs.

    npm test
    npm run build
    npm run test:e2e

RIORA BUSINESS MANAGER — FIREBASE CLOUD VERSION

WHAT THIS VERSION DOES
- Uses Firebase Authentication (email + password).
- Stores business data in Cloud Firestore.
- Syncs data live between your phone and computer when both use the same account.
- Keeps the RIORA interface and existing item, purchase, sale, edit, FIFO, report and backup features.
- Includes a one-time migration attempt from the old localStorage key on the same browser.
- Each account can read/write only its own data using the supplied Firestore rules.

IMPORTANT FIREBASE SETUP
1. Firebase Console > Authentication > Get started > Sign-in method.
2. Enable Email/Password and Save.
3. Firestore Database must be created in Production mode.
4. Firestore Database > Rules: replace the rules with the complete contents of firestore.rules, then Publish.
5. In Authentication > Settings > Authorized domains, make sure your Netlify domain is listed. Add it if needed.
6. Open this website using HTTPS (Netlify is suitable). Do not open index.html directly as a file.

ACCOUNT
- You can create the first account from the RIORA login screen.
- Use the same email/password on your laptop and phone.
- The account's data is isolated by Firebase UID. Other accounts cannot read it.

MIGRATING OLD DATA
- If this new version is deployed to the exact same Netlify site/domain as the old version, it attempts to import the old app's localStorage data automatically the first time cloud data is created for your account.
- For a safer migration, first open the OLD website on the laptop and click Export backup. Keep the JSON file.
- After signing in to this cloud version, use Import backup and select that JSON file if the cloud database is still empty.
- Import replaces the current cloud records. Do not import an old backup over newer cloud data.

DEPLOY TO NETLIFY
1. Extract this ZIP.
2. Upload the folder contents to the existing GitHub repository connected to your Netlify site, or drag the folder into Netlify manual deploy.
3. Publish the site.
4. Open the Netlify URL on both devices and sign in with the same account.

NOTES
- Firebase web apiKey is a project identifier used by the browser SDK, not an admin secret. Security is enforced by Authentication and Firestore Rules.
- Never publish Firebase Admin SDK credentials or service account JSON files.
- Firestore has usage quotas on the free Spark plan. Monitor Firebase usage.
- Export backups regularly.

PURCHASE BILLS (NEW)
- Purchases page > "Purchase bills": upload up to 4 photos per bill with the bill date (any past date works).
- Purchase history shows a "Bill" button for every purchase that has a bill on the same date.
- Photos are compressed and stored in your private Firestore space (no Firebase Storage / paid plan needed). No change to firestore.rules is needed.
- Export backup saves bill details only, not the photo files themselves.

LOCAL BACKUP ON YOUR LAPTOP (NEW)
- Top bar > "Set backup folder" (Chrome / Edge on a laptop only). Choose a folder once.
- After that, every change saves riora-latest.json, a dated riora-backup-YYYY-MM-DD.json and all bill photos (photos folder) into that folder automatically, a few seconds after each change.
- Each time you open the site in a new browser session, click "Allow backup folder" once (the browser asks permission again). Backup runs while the site is open and online.
- "Export backup" now includes bill photos inside the one JSON file. Import restores them too.
- viewer.html: double-click it on your laptop (no internet or Firebase needed), click "Open backup folder" and pick the backup folder. You can see items, stock, purchases, sales, bills and photos.
- Upload viewer.html with the other files only if you want it online too. Keep a copy on the laptop next to the backup folder.

OPENING index.html DIRECTLY FROM YOUR LAPTOP (NEW)
- The app is now a normal (non-module) script, so you can double-click index.html (file:///...) as well as use the Netlify site.
- Both use the same Firebase account and database: sign in with the same email/password and you see the same data, bills and photos. Changes made in one place appear in the other.
- The first time, keep the internet on (the Firebase scripts load from gstatic.com).
- If login fails only on the local file, check Google Cloud Console > APIs & Services > Credentials > your browser API key: it must not be restricted to the Netlify website only.

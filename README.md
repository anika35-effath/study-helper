# Study Helper — Firebase Email Auth + Dynamic Gate

## Setup Steps
1. Open **Firebase Console** -> Create a project -> **Authentication** -> enable **Email/Password**.
2. Go to **Project settings** -> **Your apps** -> Web (`</>`) -> copy `firebaseConfig` into `firebase-auth.js`.
3. In Firebase **Authentication -> Settings -> Authorized domains**, add `localhost`, `127.0.0.1`, and your GitHub Pages / deployment domain.
4. Run via a local HTTP server (e.g., VS Code Live Server or `npx serve`) or push to GitHub and deploy over HTTPS.

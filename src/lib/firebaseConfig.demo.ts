// Dummy Firebase configuration used exclusively when VITE_USE_EMULATORS=true.
// Contains zero live API keys or production project identifiers.
const demoProjectId = (import.meta.env.VITE_FIREBASE_PROJECT_ID || 'demo-4u-education').trim();
const rawDemoDatabaseId = (import.meta.env.VITE_FIREBASE_DATABASE_ID || '').trim();
const demoDatabaseId = ['','default','(default)','-default-'].includes(rawDemoDatabaseId.toLowerCase())
  ? '(default)'
  : rawDemoDatabaseId;

const demoFirebaseConfig = {
  apiKey: 'demo-api-key',
  authDomain: 'localhost',
  projectId: demoProjectId,
  storageBucket: `${demoProjectId}.firebasestorage.app`,
  messagingSenderId: '000000000000',
  appId: '1:000000000000:web:demo-emulator-app',
  firestoreDatabaseId: demoDatabaseId,
};

export default demoFirebaseConfig;

const PROJECT = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const WEB_APP = /^1:[0-9]+:web:[a-f0-9]+$/;
const WEB_KEY = /^AIza[A-Za-z0-9_-]{35}$/;

// Configuration is provided by the hosting service, never by a downloaded page.
// An omitted configuration permits local play; a partial one must fail closed.
export function firebaseConfigFromEnvironment(env) {
  const projectId = (env.FARM_FIREBASE_PROJECT_ID || '').trim();
  const appId = (env.FARM_FIREBASE_APP_ID || '').trim();
  const apiKey = (env.FARM_FIREBASE_WEB_API_KEY || '').trim();
  if (!projectId && !appId && !apiKey) return null;
  if (!PROJECT.test(projectId) || !WEB_APP.test(appId) || !WEB_KEY.test(apiKey)) {
    throw new Error('Set FARM_FIREBASE_PROJECT_ID, FARM_FIREBASE_APP_ID and FARM_FIREBASE_WEB_API_KEY together using the new project settings.');
  }
  return Object.freeze({apiKey, authDomain: projectId + '.firebaseapp.com', projectId, appId});
}

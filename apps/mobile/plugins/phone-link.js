// "Continue with Google" is in a build only when it names Google's web client; without it the app never offers it.
// The Firebase project and its public key come from the account client the core's builds use, so both sides match.
const value = (env, name) => env[name]?.trim() || undefined;

function accountClient(env) {
  const raw = value(env, "APX_ACCOUNT_CLIENT");
  if (!raw) return {};
  try {
    return JSON.parse(raw) ?? {};
  } catch {
    throw new Error("APX_ACCOUNT_CLIENT is not JSON");
  }
}

exports.phoneLink = (env) => {
  const webClientId = value(env, "APX_PHONE_GOOGLE_WEB_CLIENT_ID");
  if (!webClientId) return undefined;
  const account = accountClient(env);
  const project = value(env, "APX_PHONE_FIREBASE_PROJECT") ?? account.project;
  const apiKey = value(env, "APX_PHONE_FIREBASE_API_KEY") ?? account.apiKey;
  // A build that asks for it and cannot have it stops here: the button would be missing with nothing to say why.
  if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(webClientId))
    throw new Error("APX_PHONE_GOOGLE_WEB_CLIENT_ID is not a Google client ID");
  if (
    typeof project !== "string" ||
    !/^[a-z][a-z0-9-]{4,62}$/.test(project) ||
    typeof apiKey !== "string" ||
    !apiKey.trim()
  )
    throw new Error(
      "Pairing with Google needs the Firebase project and key: set APX_ACCOUNT_CLIENT, or APX_PHONE_FIREBASE_PROJECT and APX_PHONE_FIREBASE_API_KEY",
    );
  return { project, apiKey: apiKey.trim(), webClientId };
};

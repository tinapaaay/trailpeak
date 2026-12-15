// Turns a failed staging check into one plain sentence that says what to do (TP-069, #121).
// The daily workflow puts this sentence in the alert issue, so the owner can fix staging
// without reading the run log first.

const PAUSED = /fetch failed|ENOTFOUND|EAI_AGAIN|getaddrinfo|ECONNREFUSED|staging didn't answer/i;

export function explainFailure(message = "") {
  const m = String(message);
  if (PAUSED.test(m)) return "Staging is probably paused: open Supabase → trailpeak-staging → Restore project, then run this check again.";
  if (/No bookable trip on staging/.test(m)) return `The staging test trip has run out of dates. ${m.replace(/^No bookable trip on staging:\s*/, "Add one: ")}`;
  if (/Anonymous sign-in failed/.test(m)) return "Anonymous sign-ins are off on staging: turn them on in Authentication → Sign In / Providers (staging only, never live).";
  return `The booking test failed at this step: ${m || "unknown"}. Open the run log for details.`;
}

// Staging answers its health check when it's running. A paused or deleted project either
// doesn't resolve (fetch throws) or answers with a 5xx; both get the "paused" wording.
export async function checkReachable(url, anonKey, fetchImpl = fetch) {
  try {
    const res = await fetchImpl(`${url}/auth/v1/health`, { headers: { apikey: anonKey }, signal: AbortSignal.timeout(15000) });
    if (res.status >= 500) throw new Error(`staging didn't answer (HTTP ${res.status})`);
  } catch (e) {
    throw new Error(PAUSED.test(e.message) ? e.message : `staging didn't answer (${e.message})`);
  }
}

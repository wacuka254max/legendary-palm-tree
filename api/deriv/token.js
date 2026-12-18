/**
 * PIPVANA — the code-for-token exchange, on our own server.
 *
 * Deriv's guide: the authorization code is exchanged "from your backend, never
 * the browser". Owner, 18 Dec 2026: do it the way Shalobot does — so this is
 * Shalobot's api/_lib/deriv.js exchange(), field for field: grant_type,
 * client_id, code, code_verifier, redirect_uri, form-encoded, one try, ten
 * seconds.
 *
 * What stays as it was: deriv.js makes the PKCE pair, checks the state, and
 * keeps the token (every page reads it there). The redirect_uri is the one the
 * page's own sign-in used — this site's /home.html, the one URL registered on
 * the Deriv app, checked here — and Deriv checks it again.
 *
 *   200 { ok, access_token, expires_in }   connected
 *   400 { from: "deriv", error, message }  Deriv refused this code; it is single
 *                                          use, so the page does not try it again
 *   400/403/405 { from: "input" }          not a request this route takes
 *   502 { from: "network" | "upstream" }   Deriv not reached or busy: the page
 *                                          makes the direct exchange instead
 * The code, the verifier and the token are never written to a log.
 */

const CLIENT_ID = "34hMNQ8a0upKxPhFT6O0X";
const TOKEN_URL = "https://auth.deriv.com/oauth2/token";
const VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/; // RFC 7636
const OUR_HOSTS = ["www.pipvana.com", "pipvana.com"];
const REDIRECT_PATH = "/home.html";

async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") { try { return JSON.parse(req.body); } catch { return {}; } }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return {}; }
}

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

/** Only our own pages call this (Shalobot's sameOrigin()). */
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // same-origin fetches may leave it out
  try {
    const host = new URL(origin).host;
    return host === req.headers.host || OUR_HOSTS.includes(host);
  } catch { return false; }
}

/** The page the sign-in came back to: this host's /home.html, nothing else. */
function ourRedirect(req, uri) {
  let u;
  try { u = new URL(String(uri || "")); } catch { return ""; }
  const host = String(req.headers.host || "");
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  if (u.host !== host) return "";
  if (u.protocol !== "https:" && !(local && u.protocol === "http:")) return "";
  if (u.search || u.hash || u.username || u.password) return "";
  if (u.pathname !== REDIRECT_PATH) return "";
  return u.origin + u.pathname;
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return json(res, 405, { ok: false, from: "input", error: "method" });
  if (!sameOrigin(req)) return json(res, 403, { ok: false, from: "input", error: "origin" });

  const body = await readBody(req);
  const code = typeof body.code === "string" ? body.code : "";
  const verifier = typeof body.code_verifier === "string" ? body.code_verifier : "";
  const redirectUri = ourRedirect(req, body.redirect_uri);
  if (!code || code.length > 512) return json(res, 400, { ok: false, from: "input", error: "no_code" });
  if (!VERIFIER.test(verifier)) return json(res, 400, { ok: false, from: "input", error: "bad_verifier" });
  if (!redirectUri) return json(res, 400, { ok: false, from: "input", error: "bad_redirect" });

  let r;
  try {
    r = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: CLIENT_ID,
        code,
        code_verifier: verifier,
        redirect_uri: redirectUri,
      }),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    console.error("[deriv/token] Deriv was not reached");
    return json(res, 502, { ok: false, from: "network", error: "unreachable" });
  }

  let data = null;
  try { data = await r.json(); } catch { data = null; }

  if (r.ok && data && typeof data.access_token === "string" && data.access_token) {
    const expiresIn = typeof data.expires_in === "number" && data.expires_in > 0 ? data.expires_in : null;
    return json(res, 200, { ok: true, access_token: data.access_token, expires_in: expiresIn });
  }

  const error = data && typeof data.error === "string" ? data.error.slice(0, 60) : "";
  console.error("[deriv/token] exchange refused", r.status, error || "(no OAuth error code)");

  // Deriv's own OAuth answer about this code stands — the code is single use.
  if (error && r.status >= 400 && r.status < 500 && r.status !== 429) {
    const message = data && typeof data.error_description === "string" ? data.error_description.slice(0, 300) : "";
    return json(res, 400, { ok: false, from: "deriv", error, message });
  }
  // Busy, rate limited, or not Deriv's JSON at all: the page tries the direct way.
  return json(res, 502, { ok: false, from: "upstream", error: `upstream_${r.status}` });
};

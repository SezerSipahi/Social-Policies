const PUBLIC_SITE = "https://sezersipahi.github.io/Social-Policies/";
const PUBLIC_ORIGIN = new URL(PUBLIC_SITE).origin;
const REPOSITORY = "SezerSipahi/Social-Policies";
const OWNER_ID = 107467809;
const CONTENTS = `https://api.github.com/repos/${REPOSITORY}/contents/index.html`;
const STATE_COOKIE = "__Host-usak-github-state";
const DIGEST = /^[A-Za-z0-9_-]{43}$/;
const SHA = /^[a-f0-9]{40}$/;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function decode64(value) {
  return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (character) => character.charCodeAt(0));
}

function randomValue() {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

async function digest(value) {
  return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));
}

async function cipherKey(env) {
  const secret = env.SESSION_KEY ?? "";
  if (!DIGEST.test(secret)) throw new RequestError(503, "GitHub giriş sunucusu henüz yapılandırılmadı.");
  return crypto.subtle.importKey("raw", decode64(secret), "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function seal(env, purpose, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(purpose) },
    await cipherKey(env), encoder.encode(JSON.stringify(value)));
  return `${base64url(iv)}.${base64url(new Uint8Array(encrypted))}`;
}

async function unseal(env, purpose, value) {
  if (typeof value !== "string" || value.length > 2048 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value)) {
    throw new RequestError(401, "GitHub girişini yeniden başlatın.");
  }
  try {
    const [iv, encrypted] = value.split(".").map(decode64);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(purpose) },
      await cipherKey(env), encrypted);
    const session = JSON.parse(decoder.decode(plain));
    if (!Number.isFinite(session.expires) || session.expires <= Date.now()) throw new Error();
    return session;
  } catch {
    throw new RequestError(401, "GitHub girişinin süresi doldu. Yönetimi yeniden açın.");
  }
}

function responseHeaders(extra = {}) {
  return { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", ...extra };
}

function json(data, status = 200) {
  return Response.json(data, { status, headers: responseHeaders() });
}

function redirect(url, cookie) {
  return new Response(null, { status: 303, headers: responseHeaders({ Location: url, ...(cookie ? { "Set-Cookie": cookie } : {}) }) });
}

function stateCookie(value, seconds) {
  return `${STATE_COOKIE}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`;
}

function readStateCookie(request) {
  return request.headers.get("Cookie")?.split(/;\s*/).find((cookie) => cookie.startsWith(`${STATE_COOKIE}=`))?.slice(STATE_COOKIE.length + 1);
}

function callbackUrl(env) {
  return `${env.AUTH_ORIGIN}/auth/callback`;
}

function github(url, token, options = {}) {
  return fetch(url, {
    ...options,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "User-Agent": "Usak-2027-Social-Policies",
      "X-GitHub-Api-Version": "2022-11-28",
      ...options.headers,
    },
    redirect: "error",
    signal: AbortSignal.timeout(25000),
  });
}

function requireGitHub(response) {
  if (response.ok) return;
  if (response.status === 401) throw new RequestError(401, "GitHub oturumunun süresi doldu. Yönetimi yeniden açın.");
  if (response.status === 403 || response.status === 404) {
    throw new RequestError(403, "GitHub App kurulumu ve Social-Policies deposu için Contents yazma izni gerekiyor.");
  }
  throw new RequestError(502, "GitHub şu anda işlemi tamamlayamadı.");
}

async function checkOwner(token) {
  const response = await github("https://api.github.com/user", token);
  requireGitHub(response);
  if ((await response.json()).id !== OWNER_ID) throw new RequestError(403, "Yönetim yalnızca SezerSipahi hesabına açık.");
}

async function checkInstallation(token) {
  const response = await github("https://api.github.com/user/installations?per_page=100", token);
  requireGitHub(response);
  const installations = (await response.json()).installations;
  const installation = installations.find((item) => item.account.id === OWNER_ID);
  if (!installation || installation.permissions?.contents !== "write" || installation.suspended_at) return false;
  const access = await github(`https://api.github.com/user/installations/${installation.id}/repositories?per_page=100`, token);
  requireGitHub(access);
  return (await access.json()).repositories.some((repo) => repo.full_name.toLowerCase() === REPOSITORY.toLowerCase());
}

async function start(env, url) {
  const browserChallenge = url.searchParams.get("challenge");
  if (!DIGEST.test(browserChallenge ?? "")) throw new RequestError(400, "Girişi proje sayfasından başlatın.");

  const state = randomValue();
  const verifier = randomValue();
  const provider = new URL("https://github.com/login/oauth/authorize");
  provider.search = new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID, redirect_uri: callbackUrl(env), state,
    code_challenge: await digest(verifier), code_challenge_method: "S256" });
  const cookie = await seal(env, "oauth-state", { state, verifier, browserChallenge, expires: Date.now() + 600000 });
  return redirect(provider.href, stateCookie(cookie, 600));
}

function returnToSite(name, value) {
  const destination = new URL(PUBLIC_SITE);
  destination.hash = new URLSearchParams({ [name]: value });
  return redirect(destination.href, stateCookie("", 0));
}

async function callback(env, request, url) {
  if (url.searchParams.has("error")) return returnToSite("github-error", "cancelled");
  let state;
  try {
    state = await unseal(env, "oauth-state", readStateCookie(request));
  } catch {
    return returnToSite("github-error", "state");
  }
  const code = url.searchParams.get("code");
  if (!code || url.searchParams.get("state") !== state.state) return returnToSite("github-error", "state");

  const response = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "User-Agent": "Usak-2027-Social-Policies" },
    body: new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code,
      redirect_uri: callbackUrl(env), code_verifier: state.verifier }),
    redirect: "error",
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) return returnToSite("github-error", "exchange");
  const credential = await response.json();
  // A GitHub App user token is restricted to its installation and the current user.
  if (typeof credential.access_token !== "string" || !credential.access_token.startsWith("ghu_")) {
    return returnToSite("github-error", "exchange");
  }

  const token = credential.access_token;
  try {
    await checkOwner(token);
  } catch (error) {
    return returnToSite("github-error", error.status === 403 ? "owner" : "exchange");
  }
  if (!(await checkInstallation(token))) return returnToSite("github-error", "installation");
  const now = Date.now();
  const sessionExpires = now + Math.min(3600, credential.expires_in || 3600) * 1000;
  const handoff = await seal(env, "browser-handoff", { token, owner: OWNER_ID, browserChallenge: state.browserChallenge,
    sessionExpires, expires: now + 90000 });
  return returnToSite("github-handoff", handoff);
}

async function exchange(env, request) {
  const { handoff, verifier } = await request.json();
  const claim = await unseal(env, "browser-handoff", handoff);
  if (!DIGEST.test(verifier ?? "") || claim.browserChallenge !== await digest(verifier) || claim.owner !== OWNER_ID) {
    throw new RequestError(401, "Girişi aynı tarayıcı sekmesinden yeniden başlatın.");
  }
  const session = await seal(env, "browser-session", { token: claim.token, owner: claim.owner, expires: claim.sessionExpires });
  return json({ session });
}

async function getRevision(token) {
  const metadata = await github(`${CONTENTS}?ref=main`, token, { headers: { Accept: "application/vnd.github.object+json" } });
  requireGitHub(metadata);
  const { type, sha } = await metadata.json();
  if (type !== "file" || !SHA.test(sha)) throw new RequestError(502, "Yayın dosyası okunamadı.");
  const raw = await github(`https://api.github.com/repos/${REPOSITORY}/git/blobs/${sha}`, token,
    { headers: { Accept: "application/vnd.github.raw+json" } });
  requireGitHub(raw);
  return new Response(raw.body, { headers: responseHeaders({ "Content-Type": "text/plain; charset=utf-8", "X-Publication-SHA": sha }) });
}

async function putRevision(request, token) {
  await checkOwner(token);
  const { content, sha } = await request.json();
  if (!SHA.test(sha ?? "") || typeof content !== "string" || !content || content.length > 32 * 1024 * 1024) {
    throw new RequestError(400, "Fotoğraf yayını dosyası geçersiz veya fazla büyük.");
  }
  const write = await github(CONTENTS, token, { method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ branch: "main", message: "Proje sayfasından faaliyet fotoğraflarını yayımla", sha, content }) });
  if (write.status === 409 || write.status === 422) return json({ error: "Yayın dosyası değişti." }, write.status);
  requireGitHub(write);
  return json({ published: true });
}

async function protectedRoute(env, request, path) {
  if (request.method === "POST" && path === "/api/exchange") return exchange(env, request);
  const session = await unseal(env, "browser-session", request.headers.get("Authorization")?.match(/^Bearer (.+)$/)?.[1]);
  if (session.owner !== OWNER_ID) throw new RequestError(403, "Yönetim yalnızca SezerSipahi hesabına açık.");

  if (request.method === "GET" && path === "/api/session") {
    await checkOwner(session.token);
    return json({ owner: "SezerSipahi" });
  }
  if (request.method === "GET" && path === "/api/revision") return getRevision(session.token);
  if (request.method === "PUT" && path === "/api/revision") return putRevision(request, session.token);
  if (request.method === "POST" && path === "/api/logout") {
    const revocation = await fetch(`https://api.github.com/applications/${encodeURIComponent(env.GITHUB_CLIENT_ID)}/token`, {
      method: "DELETE",
      headers: { Accept: "application/vnd.github+json", "User-Agent": "Usak-2027-Social-Policies", "Content-Type": "application/json",
        Authorization: `Basic ${btoa(`${env.GITHUB_CLIENT_ID}:${env.GITHUB_CLIENT_SECRET}`)}` },
      body: JSON.stringify({ access_token: session.token }),
      redirect: "error",
      signal: AbortSignal.timeout(25000),
    });
    if (!revocation.ok && revocation.status !== 404) throw new RequestError(502, "GitHub oturumu kapatılamadı.");
    return json({ closed: true });
  }
  throw new RequestError(404, "İşlem bulunamadı.");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const apiRequest = url.pathname.startsWith("/api/");
    if (apiRequest && request.headers.get("Origin") !== PUBLIC_ORIGIN) return json({ error: "Bu siteye izin verilmiyor." }, 403);
    let response;
    try {
      if (apiRequest && request.method === "OPTIONS") {
        response = new Response(null, { status: 204, headers: responseHeaders({
          "Access-Control-Allow-Methods": "GET, POST, PUT", "Access-Control-Allow-Headers": "Authorization, Content-Type",
        }) });
      } else {
        const configured = url.origin === env.AUTH_ORIGIN && Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET && DIGEST.test(env.SESSION_KEY ?? ""));
        if (request.method === "GET" && url.pathname === "/health") return json({ configured }, configured ? 200 : 503);
        if (!configured) throw new RequestError(503, "GitHub giriş sunucusu henüz yapılandırılmadı.");
        if (apiRequest) response = await protectedRoute(env, request, url.pathname);
        else if (request.method === "GET" && url.pathname === "/auth/start") response = await start(env, url);
        else if (request.method === "GET" && url.pathname === "/auth/callback") response = await callback(env, request, url);
        else throw new RequestError(404, "İşlem bulunamadı.");
      }
    } catch (error) {
      if (url.pathname === "/auth/callback") return returnToSite("github-error", "exchange");
      response = error instanceof RequestError ? json({ error: error.message }, error.status) : json({ error: "GitHub girişi tamamlanamadı." }, 502);
    }
    if (!apiRequest) return response;
    response.headers.set("Access-Control-Allow-Origin", PUBLIC_ORIGIN);
    response.headers.set("Access-Control-Expose-Headers", "X-Publication-SHA");
    response.headers.set("Vary", "Origin");
    return response;
  },
};

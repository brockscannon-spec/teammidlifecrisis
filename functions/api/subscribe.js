// Cloudflare Pages Function: POST /api/subscribe
//
// Subscribes one person to the Team Midlife Crisis Beehiiv publication and
// then adds interest + source tags. There is one publication and one list.
// Do not point PUBLICATION_ID at another publication.
//
// Setup (not in this repo):
// 1. In Beehiiv, open the Team Midlife Crisis publication (pub_4a1d485d-a22b-4937-974f-182d7c9f50d1).
//    Create an API key with subscriptions:write. Add subscriptions:read if you
//    want this function to read the tags back after it writes them.
// 2. In the Cloudflare Pages project for joinmidlifecrisis.com, add an
//    encrypted environment variable named BEEHIIV_API_KEY. Do not commit the key.
//    Pages Functions run on git-connected deploys and `wrangler pages deploy`.
//    A dashboard drag-and-drop upload does not run this file.
// 3. The tags "morning", "evening", and "magnet" already exist. This function
//    sends those exact names. It does not create a form, an automation, a
//    custom field, or a newsletter list.

const PUBLICATION_ID = "pub_4a1d485d-a22b-4937-974f-182d7c9f50d1";
const API_ROOT = "https://api.beehiiv.com/v2";

const MAGNETS = {
  morning: {
    tags: ["morning", "magnet"],
    campaign: "morning-coffee",
    referringSite: "https://joinmidlifecrisis.com/morning-coffee/",
    guidePath: "/guides/morning-coffee-upgrade/",
    backPath: "/morning-coffee/",
  },
  evening: {
    tags: ["evening", "magnet"],
    campaign: "wind-down",
    referringSite: "https://joinmidlifecrisis.com/wind-down/",
    guidePath: "/guides/wind-down-playbook/",
    backPath: "/wind-down/",
  },
};

const MESSAGES = {
  origin: "Please use the signup form on joinmidlifecrisis.com.",
  fields: "Check your name, email, and the box that says we can email you. Then try again.",
  large: "That form was too long to send. Please try again.",
  type: "Please use the signup form on the page.",
  method: "Please use the signup form on the page.",
  unavailable: "Signup isn't available yet. Email brockscannon@gmail.com and Brock will add you by hand.",
  upstream: "Sorry, that didn't go through. Please try again, or email brockscannon@gmail.com.",
  invalid_email: "That email did not go through. Check it and try again, or email brockscannon@gmail.com.",
  rate: "Too many signups at once. Wait a minute and try again.",
};

export async function onRequest(context) {
  return handleSubscribe(context.request, context.env || {}, globalThis.fetch);
}

export async function handleSubscribe(request, env, fetchImpl = globalThis.fetch) {
  const json = wantsJson(request);
  if (request.method !== "POST") {
    return respond(request, json, 405, "method", MESSAGES.method, "/");
  }
  if (!originAllowed(request)) {
    return respond(request, json, 403, "origin", MESSAGES.origin, "/");
  }

  const parsed = await readPayload(request);
  if (parsed.error) {
    const code = parsed.error === "too_large" ? "large" : "type";
    const status = parsed.error === "too_large" ? 413 : 400;
    return respond(request, json, status, code, MESSAGES[code] || MESSAGES.type, "/");
  }

  const payload = parsed.data;
  if (honeyFilled(payload._honey)) {
    return json
      ? jsonResponse(200, { ok: true })
      : Response.redirect(absolute(request, "/"), 303);
  }

  const interest = cleanInterest(payload.interest);
  const magnet = interest ? MAGNETS[interest] : null;
  const firstName = cleanName(payload.first_name);
  const email = cleanEmail(payload.email);
  const back = magnet ? magnet.backPath : "/";
  if (!magnet || !firstName || !email || !consented(payload.consent)) {
    return respond(request, json, 400, "fields", MESSAGES.fields, back);
  }

  const apiKey = readApiKey(env);
  if (!apiKey) {
    return respond(request, json, 503, "not_configured", MESSAGES.unavailable, back);
  }

  try {
    const result = await subscribeAndTag(fetchImpl, apiKey, { email, firstName, interest, magnet });
    if (!result.ok) {
      const message = result.code === "rate" ? MESSAGES.rate
        : result.code === "invalid_email" ? MESSAGES.invalid_email
        : MESSAGES.upstream;
      return respond(request, json, result.status, result.code, message, back);
    }
    if (json) return jsonResponse(200, { ok: true, guide: magnet.guidePath });
    return Response.redirect(absolute(request, magnet.guidePath), 303);
  } catch (error) {
    log({ result: "exception", interest, name: error && error.name });
    return respond(request, json, 502, "upstream", MESSAGES.upstream, back);
  }
}

async function subscribeAndTag(fetchImpl, apiKey, { email, firstName, interest, magnet }) {
  const created = await beehiiv(fetchImpl, apiKey, `${API_ROOT}/publications/${PUBLICATION_ID}/subscriptions`, {
    method: "POST",
    body: {
      email,
      reactivate_existing: true,
      send_welcome_email: false,
      double_opt_override: "off",
      tier: "free",
      utm_source: "magnet",
      utm_medium: "landing-page",
      utm_campaign: magnet.campaign,
      referring_site: magnet.referringSite,
      custom_fields: [{ name: "first_name", value: firstName }],
    },
  });

  if (created.status === 401) return fail(502, "unauthorized");
  if (created.status === 429) return fail(429, "rate");

  let subscription = created.ok ? created.body && created.body.data : null;
  if (!subscription || !validSubscriptionId(subscription.id)) {
    const lookedUp = await beehiiv(
      fetchImpl,
      apiKey,
      `${API_ROOT}/publications/${PUBLICATION_ID}/subscriptions/by_email/${encodeURIComponent(email)}`,
      { method: "GET" },
    );
    if (lookedUp.status === 401) return fail(502, "unauthorized");
    if (lookedUp.status === 429) return fail(429, "rate");
    subscription = lookedUp.ok ? lookedUp.body && lookedUp.body.data : null;
  }

  if (!subscription || !validSubscriptionId(subscription.id)) {
    log({ result: "no_subscription", interest, create_status: created.status });
    return fail(502, "upstream");
  }
  if (subscription.status === "invalid") return fail(400, "invalid_email");
  if (subscription.status === "inactive" || subscription.status === "paused") {
    log({ result: "not_active", interest, status: subscription.status });
    return fail(502, "upstream");
  }

  if (Array.isArray(created.body && created.body.warnings) && created.body.warnings.length) {
    log({ result: "custom_field_warning", interest, warnings: created.body.warnings.length });
  }

  const tagUrl = new URL(`${API_ROOT}/publications/${PUBLICATION_ID}/subscriptions/${subscription.id}/tags`);
  tagUrl.searchParams.append("expand[]", "tags");
  const tagged = await beehiiv(fetchImpl, apiKey, tagUrl, {
    method: "POST",
    body: { tags: magnet.tags },
  });
  if (tagged.status === 429) return fail(429, "rate");
  if (!tagged.ok) {
    log({ result: "tag_failed", interest, status: tagged.status });
    return fail(502, "upstream");
  }

  const confirmed = await tagsConfirmed(fetchImpl, apiKey, subscription.id, magnet.tags, tagged.body);
  if (!confirmed.ok) {
    log({ result: "tags_missing", interest, verified: confirmed.verified });
    return fail(502, "upstream");
  }
  log({ result: "tagged", interest, status: subscription.status, tags_verified: confirmed.verified });
  return { ok: true };
}

async function tagsConfirmed(fetchImpl, apiKey, subscriptionId, expected, tagBody) {
  const inline = tagBody && tagBody.data && Array.isArray(tagBody.data.tags) ? tagBody.data.tags : null;
  if (inline) return { ok: hasTags(inline, expected), verified: true };

  const url = new URL(`${API_ROOT}/publications/${PUBLICATION_ID}/subscriptions/${subscriptionId}`);
  url.searchParams.append("expand[]", "tags");
  const read = await beehiiv(fetchImpl, apiKey, url, { method: "GET" });
  if (read.status === 401 || read.status === 403) {
    // The write was accepted. A write-only key cannot read the tags back.
    return { ok: true, verified: false };
  }
  const tags = read.ok && read.body && read.body.data && Array.isArray(read.body.data.tags)
    ? read.body.data.tags
    : null;
  if (!tags) return { ok: false, verified: false };
  return { ok: hasTags(tags, expected), verified: true };
}

function hasTags(actual, expected) {
  const names = new Set(actual.map((tag) => String(tag).toLowerCase()));
  return expected.every((tag) => names.has(tag));
}

function fail(status, code) {
  return { ok: false, status, code };
}

async function beehiiv(fetchImpl, apiKey, url, { method, body }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetchImpl(url, {
      method,
      headers: {
        authorization: `Bearer ${apiKey}`,
        accept: "application/json",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });
    const text = await response.text();
    let parsed = null;
    if (text) {
      try { parsed = JSON.parse(text); } catch { parsed = null; }
    }
    return { ok: response.ok, status: response.status, body: parsed };
  } finally {
    clearTimeout(timer);
  }
}

async function readPayload(request) {
  const type = (request.headers.get("content-type") || "").toLowerCase();
  if (type.includes("application/json")) {
    const raw = await request.text();
    if (raw.length > 8000) return { error: "too_large" };
    try {
      const data = JSON.parse(raw);
      if (!data || typeof data !== "object" || Array.isArray(data)) return { error: "bad_json" };
      return { data };
    } catch {
      return { error: "bad_json" };
    }
  }
  if (type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data")) {
    try {
      const form = await request.formData();
      return {
        data: {
          first_name: form.get("first_name"),
          email: form.get("email"),
          interest: form.get("interest"),
          consent: form.get("consent"),
          _honey: form.get("_honey"),
        },
      };
    } catch {
      return { error: "bad_form" };
    }
  }
  return { error: "type" };
}

function readApiKey(env) {
  const raw = env && typeof env.BEEHIIV_API_KEY === "string" ? env.BEEHIIV_API_KEY.trim() : "";
  if (!raw) return "";
  return raw.slice(0, 7).toLowerCase() === "bearer " ? raw.slice(7).trim() : raw;
}

function wantsJson(request) {
  return (request.headers.get("content-type") || "").toLowerCase().includes("application/json");
}

function originAllowed(request) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  let url;
  try { url = new URL(origin); } catch { return false; }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const local = host === "localhost" || host === "127.0.0.1" || host === "::1";
  if (url.protocol === "http:" && local) return true;
  if (url.protocol !== "https:") return false;
  if (host === "joinmidlifecrisis.com" || host.endsWith(".joinmidlifecrisis.com")) return true;
  if (host.endsWith(".pages.dev")) return true;
  return false;
}

function cleanInterest(value) {
  if (typeof value !== "string") return null;
  const interest = value.trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(MAGNETS, interest) ? interest : null;
}

function cleanName(value) {
  if (typeof value !== "string") return null;
  const name = value.replace(/\s+/g, " ").trim();
  if (name.length < 1 || name.length > 80) return null;
  if (/[\u0000-\u001f\u007f<>]/.test(name)) return null;
  return name;
}

function cleanEmail(value) {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

function consented(value) {
  return value === true || value === "yes" || value === "on";
}

function honeyFilled(value) {
  return typeof value === "string" && value.trim() !== "";
}

function validSubscriptionId(id) {
  return typeof id === "string" && /^sub_[0-9a-fA-F-]+$/.test(id);
}

function absolute(request, path) {
  return new URL(path, request.url).href;
}

function respond(request, json, status, code, message, back) {
  if (json) return jsonResponse(status, { ok: false, code, message });
  return htmlResponse(status, message, back);
}

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

function htmlResponse(status, message, back) {
  const href = typeof back === "string" && back.startsWith("/") && !back.startsWith("//") ? back : "/";
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Signup | Team Midlife Crisis</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/assets/lead-magnet.css">
</head>
<body>
<header><div class="wrap"><a href="/" aria-label="Team Midlife Crisis home"><img class="logo" src="/assets/team-midlife-crisis.png" width="235" height="157" alt="Team Midlife Crisis"></a><a class="home" href="/">Team home</a></div></header>
<div class="stripes" aria-hidden="true"></div>
<main class="section"><div class="wrap reading">
<h1>We couldn't add you just now.</h1>
<p>${escapeHtml(message)}</p>
<p><a class="button" href="${escapeHtml(href)}">Back</a></p>
</div></main>
</body>
</html>`;
  return new Response(html, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    },
  });
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function log(details) {
  console.log(JSON.stringify({ event: "magnet_subscribe", ...details }));
}

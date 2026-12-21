import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { handleSubscribe } from "../functions/api/subscribe.js";

const KEY = "test-key-not-real";
const PUBLICATION = "pub_4a1d485d-a22b-4937-974f-182d7c9f50d1";
const FORBIDDEN = [
  "pub_41cc2a6b-3577-4aa4-b9fc-37db233ac842",
  "pub_33d46d9d-1b06-4b74-9fa5-01da7ec8d347",
];

function postJson(body, origin = "https://joinmidlifecrisis.com", url = "https://joinmidlifecrisis.com/api/subscribe") {
  return new Request(url, {
    method: "POST",
    headers: {
      origin,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify(body),
  });
}

function person(overrides = {}) {
  return {
    first_name: "Casey",
    email: "Casey.Rider@example.com",
    interest: "morning",
    consent: true,
    ...overrides,
  };
}

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function mockBeehiiv(handlers) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const target = String(url);
    calls.push({ url: target, init });
    const handler = handlers.find((item) => item.match(target, init));
    if (!handler) return jsonResponse(500, { errors: [{ message: "unexpected" }] });
    return handler.respond(target, init);
  };
  return { calls, fetchImpl };
}

test("missing API key does not call Beehiiv", async () => {
  let called = false;
  const response = await handleSubscribe(postJson(person()), {}, async () => {
    called = true;
    return jsonResponse(200, {});
  });
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.ok, false);
  assert.equal(body.code, "not_configured");
  assert.equal(called, false);
  assert.doesNotMatch(body.message, /beehiiv|api key|secret/i);
});

test("rejects a foreign origin and a missing origin", async () => {
  const foreign = await handleSubscribe(postJson(person(), "https://example.com"), { BEEHIIV_API_KEY: KEY }, mustNotFetch);
  assert.equal(foreign.status, 403);
  const bare = new Request("https://joinmidlifecrisis.com/api/subscribe", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(person()),
  });
  const missing = await handleSubscribe(bare, { BEEHIIV_API_KEY: KEY }, mustNotFetch);
  assert.equal(missing.status, 403);
});

test("rejects bad input before calling Beehiiv", async () => {
  const cases = [
    person({ email: "not-an-email" }),
    person({ first_name: " " }),
    person({ consent: false }),
    person({ interest: "sisters" }),
    person({ first_name: "<script>" }),
  ];
  for (const body of cases) {
    const response = await handleSubscribe(postJson(body), { BEEHIIV_API_KEY: KEY }, mustNotFetch);
    assert.equal(response.status, 400);
  }
});

test("honeypot returns success without calling Beehiiv", async () => {
  const response = await handleSubscribe(
    postJson(person({ _honey: "https://spam.example" })),
    { BEEHIIV_API_KEY: KEY },
    mustNotFetch,
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
});

test("morning signup creates a free subscription and adds morning plus magnet", async () => {
  const { calls, fetchImpl } = mockBeehiiv([
    {
      match: (url, init) => url.endsWith("/subscriptions") && init.method === "POST",
      respond: () => jsonResponse(200, { data: { id: "sub_11111111-1111-1111-1111-111111111111", status: "validating", email: "casey.rider@example.com" } }),
    },
    {
      match: (url, init) => url.includes("/tags") && init.method === "POST",
      respond: () => jsonResponse(200, { data: { id: "sub_11111111-1111-1111-1111-111111111111", tags: ["morning", "magnet"] } }),
    },
  ]);
  const response = await handleSubscribe(postJson(person()), { BEEHIIV_API_KEY: `Bearer ${KEY}` }, fetchImpl);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, guide: "/guides/morning-coffee-upgrade/" });
  assert.equal(calls.length, 2);

  const create = calls[0];
  assert.equal(create.url, `https://api.beehiiv.com/v2/publications/${PUBLICATION}/subscriptions`);
  assert.equal(create.init.headers.authorization, `Bearer ${KEY}`);
  const payload = JSON.parse(create.init.body);
  assert.equal(payload.email, "casey.rider@example.com");
  assert.equal(payload.reactivate_existing, true);
  assert.equal(payload.send_welcome_email, false);
  assert.equal(payload.double_opt_override, "off");
  assert.equal(payload.tier, "free");
  assert.equal(payload.utm_source, "magnet");
  assert.equal(payload.utm_medium, "landing-page");
  assert.equal(payload.utm_campaign, "morning-coffee");
  assert.equal(payload.referring_site, "https://joinmidlifecrisis.com/morning-coffee/");
  assert.deepEqual(payload.custom_fields, [{ name: "first_name", value: "Casey" }]);
  assert.equal(payload.newsletter_list_ids, undefined);
  assert.equal(payload.automation_ids, undefined);
  for (const id of FORBIDDEN) assert.equal(create.url.includes(id), false);

  const tags = calls[1];
  assert.match(tags.url, /\/subscriptions\/sub_11111111-1111-1111-1111-111111111111\/tags/);
  assert.deepEqual(JSON.parse(tags.init.body), { tags: ["morning", "magnet"] });
  assert.equal(JSON.stringify(calls).includes(KEY) && tags.init.headers.authorization.includes(KEY), true);
});

test("evening signup tags evening and magnet", async () => {
  const { calls, fetchImpl } = mockBeehiiv([
    {
      match: (url, init) => url.endsWith("/subscriptions") && init.method === "POST",
      respond: () => jsonResponse(200, { data: { id: "sub_22222222-2222-2222-2222-222222222222", status: "active" } }),
    },
    {
      match: (url, init) => url.includes("/tags"),
      respond: () => jsonResponse(200, { data: { tags: ["Evening", "magnet"] } }),
    },
  ]);
  const response = await handleSubscribe(
    postJson(person({ interest: "Evening", email: "night@example.com" }), "https://preview.teammidlifecrisis.pages.dev"),
    { BEEHIIV_API_KEY: KEY },
    fetchImpl,
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).guide, "/guides/wind-down-playbook/");
  const payload = JSON.parse(calls[0].init.body);
  assert.equal(payload.utm_campaign, "wind-down");
  assert.equal(payload.referring_site, "https://joinmidlifecrisis.com/wind-down/");
  assert.deepEqual(JSON.parse(calls[1].init.body).tags, ["evening", "magnet"]);
});

test("an existing subscriber is looked up and tagged when create does not return an id", async () => {
  const { calls, fetchImpl } = mockBeehiiv([
    {
      match: (url, init) => url.endsWith("/subscriptions") && init.method === "POST",
      respond: () => jsonResponse(400, { errors: [{ message: "already subscribed" }] }),
    },
    {
      match: (url) => url.includes("/by_email/"),
      respond: () => jsonResponse(200, { data: { id: "sub_33333333-3333-3333-3333-333333333333", status: "active" } }),
    },
    {
      match: (url) => url.includes("/tags"),
      respond: () => jsonResponse(200, { data: { tags: ["morning", "magnet"] } }),
    },
  ]);
  const response = await handleSubscribe(postJson(person()), { BEEHIIV_API_KEY: KEY }, fetchImpl);
  assert.equal(response.status, 200);
  assert.match(calls[1].url, /by_email\/casey\.rider%40example\.com/);
  assert.equal(calls.length, 3);
});

test("does not claim success when the tag write fails or the tags are missing", async () => {
  const failed = mockBeehiiv([
    {
      match: (url, init) => url.endsWith("/subscriptions") && init.method === "POST",
      respond: () => jsonResponse(200, { data: { id: "sub_44444444-4444-4444-4444-444444444444", status: "active" } }),
    },
    { match: (url) => url.includes("/tags"), respond: () => jsonResponse(500, {}) },
  ]);
  const first = await handleSubscribe(postJson(person()), { BEEHIIV_API_KEY: KEY }, failed.fetchImpl);
  assert.equal(first.status, 502);

  const missing = mockBeehiiv([
    {
      match: (url, init) => url.endsWith("/subscriptions") && init.method === "POST",
      respond: () => jsonResponse(200, { data: { id: "sub_55555555-5555-5555-5555-555555555555", status: "active" } }),
    },
    { match: (url) => url.includes("/tags"), respond: () => jsonResponse(200, { data: { tags: ["morning"] } }) },
  ]);
  const second = await handleSubscribe(postJson(person()), { BEEHIIV_API_KEY: KEY }, missing.fetchImpl);
  assert.equal(second.status, 502);
  assert.equal((await second.json()).ok, false);
});

test("reads tags back when the tag response omits them", async () => {
  const { calls, fetchImpl } = mockBeehiiv([
    {
      match: (url, init) => url.endsWith("/subscriptions") && init.method === "POST",
      respond: () => jsonResponse(200, { data: { id: "sub_66666666-6666-6666-6666-666666666666", status: "active" } }),
    },
    { match: (url, init) => url.includes("/tags") && init.method === "POST", respond: () => jsonResponse(200, { data: { id: "sub_66666666-6666-6666-6666-666666666666" } }) },
    {
      match: (url, init) => url.includes("/subscriptions/sub_6666") && init.method === "GET",
      respond: () => jsonResponse(200, { data: { id: "sub_66666666-6666-6666-6666-666666666666", tags: ["magnet", "morning"] } }),
    },
  ]);
  const response = await handleSubscribe(postJson(person()), { BEEHIIV_API_KEY: KEY }, fetchImpl);
  assert.equal(response.status, 200);
  assert.equal(calls.length, 3);
});

test("a write-only key can still succeed after a tag write with no tag list", async () => {
  const { fetchImpl } = mockBeehiiv([
    {
      match: (url, init) => url.endsWith("/subscriptions") && init.method === "POST",
      respond: () => jsonResponse(200, { data: { id: "sub_77777777-7777-7777-7777-777777777777", status: "active" } }),
    },
    { match: (url) => url.includes("/tags"), respond: () => jsonResponse(200, { data: {} }) },
    { match: (url, init) => init.method === "GET", respond: () => jsonResponse(403, {}) },
  ]);
  const response = await handleSubscribe(postJson(person()), { BEEHIIV_API_KEY: KEY }, fetchImpl);
  assert.equal(response.status, 200);
});

test("invalid email status does not get tagged", async () => {
  const { calls, fetchImpl } = mockBeehiiv([
    {
      match: (url, init) => init.method === "POST" && url.endsWith("/subscriptions"),
      respond: () => jsonResponse(200, { data: { id: "sub_88888888-8888-8888-8888-888888888888", status: "invalid" } }),
    },
  ]);
  const response = await handleSubscribe(postJson(person()), { BEEHIIV_API_KEY: KEY }, fetchImpl);
  assert.equal(response.status, 400);
  assert.equal(calls.length, 1);
});

test("a browser form post redirects to the placeholder guide", async () => {
  const { fetchImpl } = mockBeehiiv([
    {
      match: (url, init) => url.endsWith("/subscriptions") && init.method === "POST",
      respond: () => jsonResponse(200, { data: { id: "sub_99999999-9999-9999-9999-999999999999", status: "active" } }),
    },
    { match: (url) => url.includes("/tags"), respond: () => jsonResponse(200, { data: { tags: ["evening", "magnet"] } }) },
  ]);
  const body = new URLSearchParams({
    first_name: "Casey",
    email: "casey@example.com",
    interest: "evening",
    consent: "yes",
  });
  const request = new Request("http://127.0.0.1:4321/api/subscribe", {
    method: "POST",
    headers: {
      origin: "http://127.0.0.1:4321",
      "content-type": "application/x-www-form-urlencoded",
    },
    body,
  });
  const response = await handleSubscribe(request, { BEEHIIV_API_KEY: KEY }, fetchImpl);
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), "http://127.0.0.1:4321/guides/wind-down-playbook/");
});

test("pages and the client do not call FormSubmit or embed a Beehiiv secret", () => {
  const files = [
    "morning-coffee/index.html",
    "wind-down/index.html",
    "guides/morning-coffee-upgrade/index.html",
    "guides/wind-down-playbook/index.html",
    "assets/lead-magnet.js",
    "assets/lead-magnet.css",
    "functions/api/subscribe.js",
  ];
  const shipped = files.map((file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8")).join("\n");
  assert.doesNotMatch(shipped, /formsubmit/i);
  assert.doesNotMatch(shipped, /BEEHIIV_API_KEY\s*[:=]\s*["'][^"']+/);
  assert.equal(shipped.includes("api.beehiiv.com"), true);
  assert.equal(readFileSync(new URL("../assets/lead-magnet.js", import.meta.url), "utf8").includes("api.beehiiv.com"), false);
  for (const id of FORBIDDEN) assert.equal(shipped.includes(id), false);
  assert.match(readFileSync(new URL("../functions/api/subscribe.js", import.meta.url), "utf8"), new RegExp(PUBLICATION));
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  assert.doesNotMatch(`${shipped}\n${readme}`, /[\u2012\u2013\u2014]|&mdash;|&ndash;/);
});

test("both landing pages mark the copy slots and tell the truth about the products", () => {
  const morning = readFileSync(new URL("../morning-coffee/index.html", import.meta.url), "utf8");
  const evening = readFileSync(new URL("../wind-down/index.html", import.meta.url), "utf8");
  for (const html of [morning, evening]) {
    for (const slot of ["MUSE:HEADLINE", "MUSE:SUBHEAD", "MUSE:BULLETS", "MUSE:GUIDE"]) {
      assert.match(html, new RegExp(slot));
    }
    assert.match(html, /action="\/api\/subscribe"/);
    assert.match(html, /locked founding pricing/);
    assert.match(html, /first access/);
    assert.match(html, /not for sale/);
    assert.match(html, /not a product yet/);
    assert.match(html, /no launch date/i);
    assert.doesNotMatch(html, /202[0-9]/);
  }
  assert.match(morning, /value="morning"/);
  assert.match(morning, /DAILY DRIVER/);
  assert.match(morning, /\/guides\/morning-coffee-upgrade\//);
  assert.match(evening, /value="evening"/);
  assert.match(evening, /OFF DUTY/);
  assert.match(evening, /\/guides\/wind-down-playbook\//);
});

test("existing site pages are unchanged", () => {
  const untouched = [
    "winter-season/index.html",
    "index.html",
    "story.html",
    "team.html",
    "privacy.html",
    "solstice-ride.html",
    "assets/team-midlife-crisis.png",
    "assets/team-training-camp.webp",
    "assets/brock-tmc-hat.webp",
    "assets/cota-logo.webp",
    "assets/founding-riders.webp",
    "assets/one-percent-trails.svg",
    "favicon.ico",
    "favicon.svg",
    "apple-touch-icon.png",
  ];
  const diff = execFileSync("git", ["diff", "HEAD", "--", ...untouched], { encoding: "utf8" });
  assert.equal(diff, "");
});

async function mustNotFetch() {
  throw new Error("Beehiiv should not be called");
}

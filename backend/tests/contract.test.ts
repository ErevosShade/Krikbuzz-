import test from "node:test";
import assert from "node:assert/strict";

const BASE_URL = process.env.API_BASE_URL || "http://localhost:3001";

async function request(
  path: string,
  options: RequestInit = {},
  token?: string
): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  const res = await fetch(`${BASE_URL}${path}`, { ...options, headers });
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body };
}

test("Krikbuzz Live API Contract", async (t) => {
  let fanToken = "";
  let freshFanToken = "";
  let adminToken = "";

  await t.test("GET /api/health returns ok", async () => {
    const { status, body } = await request("/api/health");
    assert.equal(status, 200);
    assert.equal(body?.status, "ok");
  });

  await t.test("POST /api/auth/signup creates a new user", async () => {
    const email = `test_${Date.now()}@krikbuzz.live`;
    const { status, body } = await request("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify({
        email,
        password: "password123",
        name: "Contract Tester",
      }),
    });
    assert.ok(status === 200 || status === 201, `Expected 200/201, got ${status}`);
    assert.ok(typeof body?.token === "string" && body.token.length > 0);
    assert.equal(body?.user?.email, email);
    freshFanToken = body.token;
  });

  await t.test("POST /api/auth/login authenticates fan and admin", async () => {
    const fanRes = await request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: "fan@krikbuzz.live", password: "fan123" }),
    });
    assert.equal(fanRes.status, 200);
    assert.ok(typeof fanRes.body?.token === "string");
    fanToken = fanRes.body.token;

    const adminRes = await request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: "admin@krikbuzz.live", password: "admin123" }),
    });
    assert.equal(adminRes.status, 200);
    assert.ok(typeof adminRes.body?.token === "string");
    adminToken = adminRes.body.token;
  });

  await t.test("GET /api/matches returns match list", async () => {
    const { status, body } = await request("/api/matches");
    assert.equal(status, 200);
    assert.ok(Array.isArray(body?.matches) || Array.isArray(body));
  });

  await t.test("GET /api/matches/demo/balls?since=0 returns balls array", async () => {
    const { status, body } = await request("/api/matches/demo/balls?since=0");
    assert.equal(status, 200);
    assert.ok(Array.isArray(body?.balls));
  });

  await t.test("POST /api/matches/demo/predictions submits a prediction and prevents duplicates", async () => {
    const { status, body } = await request(
      "/api/matches/demo/predictions",
      {
        method: "POST",
        body: JSON.stringify({ innings: 1, over: 99, bucket: "6-10" }),
      },
      freshFanToken
    );
    assert.ok(status === 200 || status === 201, `Expected 200/201, got ${status}`);
    assert.ok(body !== null);

    // Duplicate prediction for same over -> 409
    const dup = await request(
      "/api/matches/demo/predictions",
      {
        method: "POST",
        body: JSON.stringify({ innings: 1, over: 99, bucket: "0-5" }),
      },
      freshFanToken
    );
    assert.equal(dup.status, 409);

    // Over 0 is already started/completed once balls exist -> 400
    const ballsRes = await request("/api/matches/demo/balls?since=0");
    if (Array.isArray(ballsRes.body?.balls) && ballsRes.body.balls.length > 0) {
      const locked = await request(
        "/api/matches/demo/predictions",
        {
          method: "POST",
          body: JSON.stringify({ innings: 1, over: 0, bucket: "0-5" }),
        },
        freshFanToken
      );
      assert.equal(locked.status, 400);
    }
  });

  await t.test("GET /api/matches/demo/leaderboard returns leaderboard", async () => {
    const { status, body } = await request("/api/matches/demo/leaderboard");
    assert.equal(status, 200);
    assert.ok(Array.isArray(body?.leaderboard) || Array.isArray(body));
  });

  await t.test("POST /api/matches/demo/chat posts clean message, blocks abuse (422), and rate limits (429)", async () => {
    const clean = await request(
      "/api/matches/demo/chat",
      {
        method: "POST",
        body: JSON.stringify({ text: "Great bowling spell!" }),
      },
      freshFanToken
    );
    assert.ok(clean.status === 200 || clean.status === 201, `Expected 200/201, got ${clean.status}`);

    const abusive = await request(
      "/api/matches/demo/chat",
      {
        method: "POST",
        body: JSON.stringify({ text: "fuck this rigged match" }),
      },
      freshFanToken
    );
    assert.equal(abusive.status, 422);

    // 4 more clean messages (total 5 in window) then 6th should return 429
    let hitRateLimit = false;
    for (let i = 0; i < 6; i++) {
      const r = await request(
        "/api/matches/demo/chat",
        {
          method: "POST",
          body: JSON.stringify({ text: `Cheer ${i}!` }),
        },
        freshFanToken
      );
      if (r.status === 429) {
        hitRateLimit = true;
        break;
      }
    }
    assert.equal(hitRateLimit, true, "Expected 429 rate limit after 5 messages in 10s");
  });

  await t.test("POST /api/matches/demo/ask returns grounded answer", async () => {
    const { status, body } = await request(
      "/api/matches/demo/ask",
      {
        method: "POST",
        body: JSON.stringify({ question: "What is the current score?" }),
      },
      freshFanToken
    );
    assert.equal(status, 200);
    assert.ok(typeof body?.answer === "string" && body.answer.length > 0);
  });

  await t.test("POST /api/matches/demo/simulate returns 403 for fan and 200 for admin", async () => {
    const fanSim = await request(
      "/api/matches/demo/simulate",
      { method: "POST", body: JSON.stringify({}) },
      freshFanToken
    );
    assert.equal(fanSim.status, 403);

    const adminSim = await request(
      "/api/matches/demo/simulate",
      { method: "POST", body: JSON.stringify({}) },
      adminToken
    );
    assert.equal(adminSim.status, 200);
  });
});

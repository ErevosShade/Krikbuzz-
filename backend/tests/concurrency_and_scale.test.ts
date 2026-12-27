import test from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { WebSocket } from "ws";

const BACKEND_DIR = path.resolve(import.meta.dirname, "..");

async function waitForHealth(baseUrl: string, timeoutMs = 15000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server at ${baseUrl} did not become healthy within ${timeoutMs}ms`);
}

function startBackendInstance(port: number): ChildProcess {
  const child = spawn(process.execPath, ["dist/index.js"], {
    cwd: BACKEND_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      DISABLE_SIMULATOR: "true",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stderr?.on("data", (d) => {
    const msg = d.toString().trim();
    if (msg) console.error(`[inst:${port}]`, msg);
  });
  return child;
}

async function stopInstance(child: ChildProcess): Promise<void> {
  if (child.killed || child.exitCode !== null) return;
  child.kill();
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 2000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function loginAdmin(baseUrl: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "admin@krikbuzz.live", password: "admin123" }),
  });
  const data = (await res.json()) as { token: string };
  assert.ok(data.token, "Admin login must return token");
  return data.token;
}

async function getMaxSeq(baseUrl: string): Promise<number> {
  const res = await fetch(`${baseUrl}/api/matches/demo/balls?since=0`);
  const data = (await res.json()) as { balls: Array<{ seq: number }> };
  if (!data.balls.length) return 0;
  return Math.max(...data.balls.map((b) => b.seq));
}

test("Concurrency & 2-Instance Redis Pub/Sub Suite", async (t) => {
  const PORT_1 = 3101;
  const PORT_2 = 3102;
  const URL_1 = `http://localhost:${PORT_1}`;
  const URL_2 = `http://localhost:${PORT_2}`;
  const WS_1 = `ws://localhost:${PORT_1}/ws`;
  const WS_2 = `ws://localhost:${PORT_2}/ws`;

  const inst1 = startBackendInstance(PORT_1);
  const inst2 = startBackendInstance(PORT_2);

  t.after(async () => {
    await Promise.all([stopInstance(inst1), stopInstance(inst2)]);
  });

  await Promise.all([waitForHealth(URL_1), waitForHealth(URL_2)]);
  const adminToken = await loginAdmin(URL_1);

  await t.test("Concurrent POST /simulate calls produce strictly unique sequential balls", async () => {
    const startSeq = await getMaxSeq(URL_1);
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        fetch(`${URL_1}/api/matches/demo/simulate`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({}),
        }).then((r) => r.json() as Promise<{ ball: { seq: number } }>)
      )
    );

    const seqs = results.map((r) => r.ball.seq).sort((a, b) => a - b);
    assert.equal(new Set(seqs).size, 5, "All 5 concurrent balls must have unique seq");
    for (let i = 0; i < 5; i++) {
      assert.equal(seqs[i], startSeq + i + 1);
    }
  });

  await t.test("Reconnect replay delivers missed balls in strict seq order with no duplicates", async () => {
    const maxSeq = await getMaxSeq(URL_1);
    const since = Math.max(0, maxSeq - 3);
    const expectedCount = maxSeq - since;

    const received: number[] = [];
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(`${WS_1}?matchId=demo&since=${since}`);
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error(`Timed out waiting for ${expectedCount} replay balls`));
      }, 5000);

      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString()) as { type: string; seq: number };
        if (msg.type === "ball") {
          received.push(msg.seq);
          if (received.length === expectedCount) {
            clearTimeout(timer);
            ws.close();
            resolve();
          }
        }
      });
      ws.on("error", reject);
    });

    assert.equal(received.length, expectedCount);
    for (let i = 0; i < received.length; i++) {
      assert.equal(received[i], since + i + 1);
    }
  });

  await t.test("50 concurrent WebSocket clients receive simulated ball within 1 second", async () => {
    const maxSeq = await getMaxSeq(URL_1);
    const targetSeq = maxSeq + 1;

    const clients: WebSocket[] = [];
    const receivedPromises: Array<Promise<number>> = [];

    for (let i = 0; i < 50; i++) {
      const ws = new WebSocket(`${WS_1}?matchId=demo&since=${maxSeq}`);
      clients.push(ws);

      const p = new Promise<number>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Client ${i} timed out`)), 3000);
        ws.on("message", (raw) => {
          const msg = JSON.parse(raw.toString()) as { type: string; seq: number };
          if (msg.type === "ball" && msg.seq === targetSeq) {
            clearTimeout(timer);
            resolve(Date.now());
          }
        });
        ws.on("error", reject);
      });
      receivedPromises.push(p);
    }

    // Wait for all 50 sockets to open
    await Promise.all(
      clients.map(
        (ws) =>
          new Promise<void>((resolve, reject) => {
            if (ws.readyState === WebSocket.OPEN) return resolve();
            ws.once("open", () => resolve());
            ws.once("error", reject);
          })
      )
    );

    const triggerTime = Date.now();
    const simRes = await fetch(`${URL_1}/api/matches/demo/simulate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({}),
    });
    assert.equal(simRes.status, 200);

    const arrivalTimes = await Promise.all(receivedPromises);
    const maxLatency = Math.max(...arrivalTimes.map((t) => t - triggerTime));
    assert.ok(maxLatency < 1000, `Expected max latency < 1000ms, got ${maxLatency}ms`);

    for (const ws of clients) ws.close();
  });

  await t.test("2-Instance Redis Pub/Sub fans out ball from Instance 1 to client on Instance 2", async () => {
    const maxSeq = await getMaxSeq(URL_1);
    const targetSeq = maxSeq + 1;

    const ws1 = new WebSocket(`${WS_1}?matchId=demo&since=${maxSeq}`);
    const ws2 = new WebSocket(`${WS_2}?matchId=demo&since=${maxSeq}`);

    await Promise.all([
      new Promise<void>((res, rej) => {
        ws1.once("open", () => res());
        ws1.once("error", rej);
      }),
      new Promise<void>((res, rej) => {
        ws2.once("open", () => res());
        ws2.once("error", rej);
      }),
    ]);

    const waitBall = (ws: WebSocket, label: string) =>
      new Promise<{ seq: number; receivedAt: number }>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`${label} did not receive ball`)), 3000);
        ws.on("message", (raw) => {
          const msg = JSON.parse(raw.toString()) as { type: string; seq: number };
          if (msg.type === "ball" && msg.seq === targetSeq) {
            clearTimeout(timer);
            resolve({ seq: msg.seq, receivedAt: Date.now() });
          }
        });
      });

    const p1 = waitBall(ws1, "Instance 1 WS");
    const p2 = waitBall(ws2, "Instance 2 WS");

    const triggerTime = Date.now();
    const simRes = await fetch(`${URL_1}/api/matches/demo/simulate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({}),
    });
    assert.equal(simRes.status, 200);

    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.seq, targetSeq);
    assert.equal(r2.seq, targetSeq);
    assert.ok(r1.receivedAt - triggerTime < 1000);
    assert.ok(r2.receivedAt - triggerTime < 1000);

    ws1.close();
    ws2.close();
  });
});

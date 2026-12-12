import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const exec = promisify(execFile);
const command = process.env.ANYUSE_TEST_BINARY || process.execPath;
const prefix = process.env.ANYUSE_TEST_BINARY ? [] : [fileURLToPath(new URL("../dist/index.js", import.meta.url))];
const fixedQuote = { id: "automatic-quote", price_usd: "0.020001", requires_budget: false };
const run = ["run", "redbook.note.search", "--input", '{"keyword":"咖啡"}'];

async function fixture(t, respond = req => req.url === "/v1/quotes"
  ? [201, fixedQuote]
  : [200, { id: "job", status: "succeeded", cost_usd: "0.020001" }]) {
  const dir = await mkdtemp(join(tmpdir(), "anyuse-run-"));
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const data = Buffer.concat(chunks);
    const body = req.headers["content-type"] === "application/octet-stream"
      ? data
      : data.length ? JSON.parse(data.toString()) : undefined;
    const request = { url: req.url, method: req.method, headers: req.headers, body };
    requests.push(request);
    const response = respond(request);
    if (response === null) { res.destroy(); return; }
    res.writeHead(response[0], { "Content-Type": "application/json" });
    res.end(JSON.stringify(response[1]));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { server.closeAllConnections(); server.close(); await rm(dir, { recursive: true, force: true }); });
  const env = { ...process.env, ANYUSE_API_KEY: "test-key", ANYUSE_API_URL: `http://127.0.0.1:${server.address().port}`, ANYUSE_CONFIG_FILE: join(dir, "config.json") };
  delete env.ANYUSE_MAX_COST;
  return { dir, requests, env, cli: (args, overrides = {}) => exec(command, [...prefix, ...args], { cwd: dir, env: { ...env, ...overrides }, timeout: 10000 }) };
}
function failed(code) {
  return error => {
    assert.equal(error.code, 1);
    assert.equal(error.stdout, "");
    const result = JSON.parse(error.stderr.trim().split("\n").at(-1));
    assert.equal(result.error.code, code);
    return true;
  };
}

test("one run quotes and executes without confirmation, retaining receipt and recovery fields", async t => {
  const f = await fixture(t);
  await writeFile(join(f.dir, "input.json"), '{"keyword":"咖啡"}');
  const { stdout, stderr } = await f.cli(["run", "redbook.note.search", "--input", "@input.json", "--max-cost", "0.03", "--idempotency-key", "original", "--wait", "--no-input"]);
  assert.deepEqual(f.requests.map(r => r.url), ["/v1/quotes", "/v1/executions", "/v1/executions/job"]);
  assert.deepEqual(f.requests[0].body, { operation: "redbook.note.search", input: { keyword: "咖啡" } });
  assert.deepEqual(f.requests[1].body, { quote_id: "automatic-quote", max_cost_usd: "0.03" });
  assert.equal(f.requests[1].headers["idempotency-key"], "original");
  const result = JSON.parse(stdout);
  assert.equal(result.id, "job");
  assert.equal(result.quote_id, "automatic-quote");
  assert.equal(result.idempotency_key, "original");
  assert.equal(result.max_cost_usd, "0.03");
  assert.equal(result.cost_usd, "0.020001");
  assert.match(stderr, /Charged: USD 0.020001/);
  assert.doesNotMatch(stderr, /Allow USD/);
});

test("default budget is opt-in, persistent, removable and works without API credentials", async t => {
  const f = await fixture(t);
  await assert.rejects(f.cli(run), failed("budget_required"));
  assert.equal(f.requests.length, 0);
  const offline = { ANYUSE_API_KEY: "", ANYUSE_API_URL: "invalid-url" };
  await f.cli(["config", "set", "max-cost", "0.03"], offline);
  assert.equal(JSON.parse((await f.cli(["config", "get"], offline)).stdout).max_cost_usd, "0.03");
  await f.cli(run);
  assert.equal(f.requests.at(-1).body.max_cost_usd, "0.03");
  await f.cli(["config", "unset", "max-cost"], offline);
  await assert.rejects(f.cli(run), failed("budget_required"));
  assert.deepEqual(JSON.parse(await readFile(f.env.ANYUSE_CONFIG_FILE, "utf8")), {});
});

test("explicit budget overrides environment, which overrides saved default; zero is an explicit limit", async t => {
  const f = await fixture(t);
  await f.cli(["config", "set", "max-cost", "0.01"]);
  await f.cli(run, { ANYUSE_MAX_COST: "0.03" });
  assert.equal(f.requests.at(-1).body.max_cost_usd, "0.03");
  await f.cli([...run, "--max-cost", "0.04"], { ANYUSE_MAX_COST: "0.03" });
  assert.equal(f.requests.at(-1).body.max_cost_usd, "0.04");
  const count = f.requests.filter(r => r.url === "/v1/executions").length;
  await assert.rejects(f.cli([...run, "--max-cost", "0"], { ANYUSE_MAX_COST: "0.03" }), failed("budget_exceeded"));
  assert.equal(f.requests.filter(r => r.url === "/v1/executions").length, count);
});

test("non-interactive over-budget run stops before execution and compares micro-USD exactly", async t => {
  const f = await fixture(t);
  for (const extra of [[], ["--no-input"]]) {
    await assert.rejects(f.cli([...run, "--max-cost", "0.020000", ...extra]), failed("budget_exceeded"));
  }
  assert(f.requests.every(r => r.url === "/v1/quotes"));
  await f.cli([...run, "--max-cost", "0.020001"]);
  assert.equal(f.requests.at(-1).url, "/v1/executions");
});

test("metered quote requires a positive budget and never interprets zero price as free", async t => {
  const f = await fixture(t, req => req.url === "/v1/quotes"
    ? [201, { ...fixedQuote, requires_budget: true, price_usd: "0.000000" }]
    : [202, { id: "metered", status: "running", cost_usd: null }]);
  await assert.rejects(f.cli([...run, "--max-cost", "0"]), failed("budget_required"));
  assert.equal(f.requests.length, 1);
  const result = await f.cli([...run, "--max-cost", "0.15"]);
  assert.equal(f.requests.at(-1).body.max_cost_usd, "0.15");
  assert.equal(JSON.parse(result.stdout).cost_usd, null);
  assert.doesNotMatch(result.stderr, /Charged:/);
});

test("free fixed-price operation accepts an explicit zero budget", async t => {
  const f = await fixture(t, req => [200, req.url === "/v1/quotes" ? { ...fixedQuote, price_usd: "0.000000" } : { id: "free", cost_usd: "0.000000" }]);
  await f.cli([...run, "--max-cost", "0"]);
  assert.equal(f.requests.at(-1).body.max_cost_usd, "0");
});

test("GSC without a configured budget sends an explicit zero only for a fixed free quote", async t => {
  const free = { ...fixedQuote, price_usd: "0.000000", pricing: { meter: "request" } };
  let quote = free;
  const f = await fixture(t, req => [200, req.url === "/v1/quotes" ? quote : { id: "free" }]);
  const args = ["run", "gsc.site.list", "--input", "{}", "--no-input"];
  await f.cli(args);
  assert.deepEqual(f.requests.map(r => r.url), ["/v1/quotes", "/v1/executions"]);
  assert.equal(f.requests[1].body.max_cost_usd, "0");

  for (const changes of [
    { price_usd: "0.000001" },
    { requires_budget: true },
    { pricing: undefined },
    { pricing: { meter: "upstream_nano_usd", usage_hold_usd: "0.000000" } },
  ]) {
    quote = { ...free, ...changes };
    await assert.rejects(f.cli(args), failed("budget_required"));
  }
  quote = { ...free, price_usd: undefined };
  await assert.rejects(f.cli(args), failed("client_error"));
  assert.equal(f.requests.filter(r => r.url === "/v1/executions").length, 1);
});

test("invalid budgets and ambiguous run arguments fail before network access", async t => {
  const f = await fixture(t);
  for (const amount of ["-1", "NaN", "1e3", "", "0.0000001", "1000000000", "01", " 1"]) {
    await assert.rejects(f.cli([...run, "--max-cost", amount]), failed("client_error"));
    await assert.rejects(f.cli(["config", "set", "max-cost", amount]), failed("client_error"));
  }
  for (const args of [
    [...run, "--quote", "other"], ["run", "--quote", "other", "--input", "{}"],
    [...run, "extra"], [...run, "--wait", "--timeout", "0"],
    [...run, "--idempotency-key", ""], ["run", "redbook.note.search"],
    ["run", "redbook.note.search", "--input", "not-json"],
  ]) await assert.rejects(f.cli([...args, "--max-cost", "0.03"]), failed("client_error"));
  assert.equal(f.requests.length, 0);
});

test("invalid saved config fails visibly; explicit budget can bypass it", async t => {
  const f = await fixture(t);
  await writeFile(f.env.ANYUSE_CONFIG_FILE, '{"max_cost_usd":false}');
  await assert.rejects(f.cli(run), failed("client_error"));
  assert.equal(f.requests.length, 0);
  await f.cli([...run, "--max-cost", "0.03"]);
  assert.equal(f.requests.at(-1).url, "/v1/executions");
});

test("quote API failures and malformed pricing responses never submit executions", async t => {
  for (const response of [[503, { error: { code: "pricing_unavailable", message: "Unavailable" } }], [200, { id: "missing-price" }], [200, { ...fixedQuote, price_usd: "-1" }]]) {
    const f = await fixture(t, () => response);
    await assert.rejects(f.cli([...run, "--max-cost", "0.03"]));
    assert.deepEqual(f.requests.map(r => r.url), ["/v1/quotes"]);
  }
});

test("lost or unconfirmed automatic dispatch preserves original quote, budget and key without retry", async t => {
  for (const response of [null, [503, { execution_id: "pending-job", error: { code: "dispatch_unconfirmed", message: "Keep original request" } }]]) {
    const f = await fixture(t, req => req.url === "/v1/quotes" ? [201, fixedQuote] : response);
    await assert.rejects(f.cli([...run, "--max-cost", "0.03", "--idempotency-key", "original"]), error => {
      assert.equal(error.code, 1);
      const data = JSON.parse(error.stderr.trim().split("\n").at(-1));
      assert.equal(data.quote_id, "automatic-quote");
      assert.equal(data.max_cost_usd, "0.03");
      assert.equal(data.idempotency_key, "original");
      if (response) assert.equal(data.execution_id, "pending-job");
      assert.match(error.stderr, /Quote-ID: automatic-quote/);
      return true;
    });
    assert.deepEqual(f.requests.map(r => r.url), ["/v1/quotes", "/v1/executions"]);
  }
});

test("manual quote remains free and replay submits only the original quote and budget", async t => {
  const f = await fixture(t);
  const quote = JSON.parse((await f.cli(["quote", "redbook.note.search", "--input", "{}"])).stdout);
  await f.cli(["run", "--quote", quote.id, "--max-cost", "0.03", "--idempotency-key", "original"]);
  assert.deepEqual(f.requests.map(r => r.url), ["/v1/quotes", "/v1/executions"]);
  assert.equal(f.requests[1].headers["idempotency-key"], "original");
});

test("released terminal outcomes report zero cost and never repeat the paid submission", async t => {
  for (const [status, exitCode] of [["failed", 4], ["canceled", 0], ["unknown", 5]]) {
    const f = await fixture(t, req => req.url === "/v1/quotes" ? [201, fixedQuote] : [200, {
      id: "released-job", status, cost_usd: "0.000000",
    }]);
    let result;
    try {
      result = {code: 0, ...await f.cli([...run, "--max-cost", "0.03", "--wait"])};
    } catch (error) {
      result = error;
    }
    assert.equal(result.code, exitCode);
    const execution = JSON.parse(result.stdout);
    assert.equal(execution.status, status);
    assert.equal(execution.cost_usd, "0.000000");
    assert.match(result.stderr, /Charged: USD 0.000000/);
    assert.doesNotMatch(result.stderr, /final cost pending/);
    assert.deepEqual(f.requests.map(r => r.url), ["/v1/quotes", "/v1/executions", "/v1/executions/released-job"]);
  }
});

test("Jina Search uses the quoted hold and respects a configured lower limit", async t => {
  const f = await fixture(t, req => req.url === "/v1/quotes"
    ? [201, { ...fixedQuote, price_usd: "0.105000", pricing: { usage_hold_usd: "0.105000" } }]
    : [202, { id: "search", status: "succeeded", cost_usd: "0.001050" }]);
  const search = ["run", "search.jina.web", "--input", '{"query":"coffee"}', "--no-input"];
  await f.cli(search);
  assert.equal(f.requests.at(-1).body.max_cost_usd, "0.105000");
  await assert.rejects(f.cli(search, { ANYUSE_MAX_COST: "0.000525" }), failed("budget_exceeded"));
  assert.equal(f.requests.filter(r => r.url === "/v1/executions").length, 1);
});

test("saved Jina quote can use its disclosed hold and replay the same omitted amount", async t => {
  const f = await fixture(t, req => {
    const valid = req.body.quote_id === "jina" && req.body.max_cost_usd === undefined;
    return valid ? [202, { id: "existing", status: "succeeded", cost_usd: "0.001050" }]
      : [400, { error: { code: "invalid_amount", message: "Maximum required for this quote." } }];
  });
  const args = ["run", "--quote", "jina", "--idempotency-key", "same", "--no-input"];
  for (let i = 0; i < 2; i++) {
    const result = JSON.parse((await f.cli(args)).stdout);
    assert.equal(result.id, "existing");
    assert.equal(Object.hasOwn(result, "max_cost_usd"), false);
    assert.deepEqual(f.requests.at(-1).body, { quote_id: "jina" });
  }
  await assert.rejects(f.cli(["run", "--quote", "other", "--no-input"]), failed("invalid_amount"));
  assert.equal(f.requests.length, 3);
});

test("im upload-avatar submits the original bytes once and rejects oversized files locally", async t => {
  const f = await fixture(t, () => [200, { avatar_url: "https://assets.anyuse.app/im/avatars/test/avatar.png" }]);
  const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 255]);
  const file = join(f.dir, "my image.png");
  await writeFile(file, bytes);
  const { stdout } = await f.cli(["im", "upload-avatar", file]);
  assert.match(JSON.parse(stdout).avatar_url, /^https:/);
  assert.equal(f.requests[0].url, "/v1/im/connection/avatar");
  assert.equal(f.requests[0].method, "PUT");
  assert.equal(f.requests[0].headers.authorization, "Bearer test-key");
  assert.deepEqual(f.requests[0].body, bytes);
  await writeFile(file, Buffer.alloc(5 * 1024 * 1024 + 1));
  await assert.rejects(f.cli(["im", "upload-avatar", file]), /5 MiB/);
  assert.equal(f.requests.length, 1);
});

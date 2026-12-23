import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, get } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import { name, version } from "../package.json";
import { registry, resolvePublic } from "./public-resolution.mjs";

const manifest = "/@clockwork-kitten%2fcrucible";
const archive = `${name}/-/crucible-${version}.tgz`;
const stale = {
  _id: name,
  name,
  versions: { "0.0.0-stage": { name, version: "0.0.0-stage" } },
};

async function proof({
  change = {},
  failAt,
  realTime = false,
  replies = [],
  slow = 0,
} = {}) {
  const directory = mkdtempSync(path.join(tmpdir(), "crucible-registry-"));
  const events = [];
  const starts = [];
  const timestamps = [];
  const log = vi.fn();
  let time = 0;
  let closed = false;
  let bytes;
  let visible;
  function publish() {
    events.push("publish");
    mkdirSync(path.join(directory, "package"));
    writeFileSync(
      path.join(directory, "package/package.json"),
      JSON.stringify({ name, version }),
    );
    bytes = execFileSync("tar", ["-czf", "-", "package/package.json"], {
      cwd: directory,
      env: { ...process.env, COPYFILE_DISABLE: "1" },
    });
    const integrity = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
    const distribution = {
      attestations: {
        provenance: { predicateType: "https://slsa.dev/provenance/v1" },
      },
      integrity,
      tarball: `${registry}${archive}`,
    };
    visible = {
      _id: name,
      name,
      versions: { [version]: { dist: distribution, name, version } },
    };
    return {
      EXPECTED_CANDIDATE: `${name}@${version}`,
      EXPECTED_INTEGRITY: integrity,
      EXPECTED_REGISTRY: registry,
      ...change,
    };
  }

  const server = createServer((request, response) => {
    const index = timestamps.length;
    timestamps.push(performance.now());
    events.push(request.url);
    if (index === 0) time += slow;
    const reply = replies[index];
    if (reply === "hang") {
      response.on("close", () => {
        closed = true;
      });
      response.write("partial");
      return;
    }
    if (typeof reply === "number") {
      response.writeHead(reply).end("private-data");
      return;
    }
    if (request.url === `/${archive}`) {
      response.end(reply ?? bytes);
      return;
    }
    response.end(
      JSON.stringify(
        typeof reply === "function" ? reply(visible) : (reply ?? visible),
      ),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  let error;
  try {
    const packed = await resolvePublic(directory, publish(), {
      log,
      now: realTime ? undefined : () => time,
      request(url, options) {
        expect(url.startsWith(registry)).toBe(true);
        starts.push(realTime ? performance.now() : time);
        return get(`${origin}${new URL(url).pathname}`, options);
      },
      wait: realTime
        ? undefined
        : async (delay) => {
            time += delay;
          },
    });
    expect(packed.files.map((file) => file.path)).toEqual(["package.json"]);
    for (const stage of ["install", "signatures", "suite"]) {
      events.push(stage);
      if (stage === failAt) throw new Error(stage);
    }
  } catch (error_) {
    error = error_;
  } finally {
    server.close();
    rmSync(directory, { force: true, recursive: true });
    if (replies.includes("hang"))
      await vi.waitFor(() => expect(closed).toBe(true));
  }
  expect(events.filter((event) => event === "publish")).toHaveLength(1);
  expect(timestamps).toHaveLength(starts.length);
  expect(JSON.stringify(log.mock.calls)).not.toContain("private-data");
  return { closed, error, events, starts, timestamps };
}

describe("published consumer against a loopback registry", () => {
  const reads = ["publish", manifest, `/${archive}`, manifest];
  const downstream = ["install", "signatures", "suite"];
  it("spaces real requests and refuses HTTP 404 after stale metadata", async () => {
    const result = await proof({ realTime: true, replies: [stale, 404] });
    expect(result.error.message).toContain("HTTP 404");
    expect(result.events).toEqual(["publish", manifest, manifest]);
    expect(result.starts[1] - result.starts[0]).toBeGreaterThanOrEqual(6000);
    expect(result.timestamps[1] - result.timestamps[0]).toBeGreaterThan(5500);
  }, 15_000);
  it("completes the real offline archive inspection and runs each stage once", async () => {
    const result = await proof();
    expect(result.error).toBeUndefined();
    expect(result.events).toEqual([...reads, ...downstream]);
    expect(result.starts).toEqual([0, 6000, 12_000]);
  });

  it("handles stale pack and view documents without redownloading", async () => {
    const result = await proof({
      replies: [stale, undefined, undefined, stale],
      slow: 8000,
    });
    expect(result.error).toBeUndefined();
    expect(result.events).toEqual([
      "publish",
      manifest,
      manifest,
      `/${archive}`,
      manifest,
      manifest,
      ...downstream,
    ]);
    expect(result.starts).toEqual([0, 8000, 14_000, 20_000, 26_000]);
  });

  it("cannot recover from a corrupt first tarball even if the next would be good", async () => {
    const result = await proof({ replies: [undefined, "bad bytes"] });
    expect(result.error.message).toMatch(/archive: integrity mismatch/);
    expect(result.events).toEqual(reads.slice(0, 3));
  });

  it("stops before a zero-budget request", async () => {
    const result = await proof({
      replies: Array.from({ length: 31 }, () => stale),
    });
    expect(result.error.message).toMatch(
      /attempt=30 elapsed=174000ms .*exhausted/,
    );
    expect(result.starts).toEqual(
      Array.from({ length: 30 }, (_, index) => 6000 * index),
    );
    expect(result.events.slice(1)).toEqual(
      Array.from({ length: 30 }, () => manifest),
    );
  });

  it("aborts a hanging body at the remaining deadline and closes the connection", async () => {
    const result = await proof({ replies: [stale, "hang"], slow: 179_750 });
    expect(result.error.message).toMatch(/timeout/);
    expect(result.starts).toEqual([0, 179_750]);
    expect(result.closed).toBe(true);
    expect(performance.now() - result.timestamps[1]).toBeGreaterThan(150);
    expect(performance.now() - result.timestamps[1]).toBeLessThan(2000);
  });

  it.each([401, 403, 404, 500, 302])("refuses HTTP %i", async (status) => {
    const result = await proof({ replies: [status] });
    expect(result.error.message).toContain(`HTTP ${status}`);
    expect(result.events).toEqual(["publish", manifest]);
  });

  it.each([
    { ...stale, name: "other" },
    { ...stale, error: "private-data" },
    { ...stale, time: { unpublished: {} } },
    { ...stale, versions: {} },
    { ...stale, versions: { [version]: { name, version: "wrong" } } },
  ])("rejects invalid or ambiguous metadata", async (document) => {
    const result = await proof({ replies: [document] });
    expect(result.error.message).toMatch(/metadata|identity/);
    expect(result.events).toEqual(["publish", manifest]);
  });

  it.each([
    { EXPECTED_CANDIDATE: `${name}@${version}0` },
    { EXPECTED_REGISTRY: "https://other.example/" },
    { EXPECTED_INTEGRITY: "" },
  ])("refuses wrong publication before any read", async (change) => {
    const result = await proof({ change });
    expect(result.error.message).toMatch(/candidate/);
    expect(result.events).toEqual(["publish"]);
  });

  it("does not retry a missing provenance assertion", async () => {
    const result = await proof({
      replies: [
        undefined,
        undefined,
        (document) => {
          delete document.versions[version].dist.attestations;
          return document;
        },
      ],
    });
    expect(result.error.message).toMatch(/provenance/);
    expect(result.events).toEqual(reads);
  });

  it.each(downstream)("stops on %s failure", async (failAt) => {
    const result = await proof({ failAt });
    expect(result.error.message).toBe(failAt);
    expect(result.events).toEqual([
      ...reads,
      ...downstream.slice(0, downstream.indexOf(failAt) + 1),
    ]);
  });
});

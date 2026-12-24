import { execFileSync, spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const { jobs } = JSON.parse(
  execFileSync("bun", [
    "-e",
    'console.log(JSON.stringify(Bun.YAML.parse(await Bun.file(".github/workflows/publish.yml").text())))',
  ]),
);

describe.each([
  ["verify", jobs.verify, jobs["verify-macos"], "ci"],
  [
    "public-proof",
    jobs["public-proof"],
    jobs["public-proof-macos"],
    "test:public",
  ],
])("%s macOS release gate", (stage, linux, job, command) => {
  const gate = job.steps.at(-1);

  it("keeps Linux parallel and macOS on one runner", () => {
    expect(linux.strategy).toEqual({
      "fail-fast": false,
      matrix: { node: [24, 26], os: ["ubuntu-latest"] },
    });
    expect(job["runs-on"]).toBe("macos-latest");
    expect(job.strategy).toBeUndefined();
  });

  it("checks the selected runtime before isolated installs and proof", () => {
    const [, checkout24, setup24, proof24, checkout26, setup26, proof26] =
      job.steps;
    expect([checkout26.if, setup26.if, proof26.if]).toEqual([
      "${{ !cancelled() && steps.bun.outcome == 'success' }}",
      "${{ !cancelled() && steps.checkout26.outcome == 'success' }}",
      "${{ !cancelled() && steps.setup26.outcome == 'success' }}",
    ]);
    for (const [checkout, setup, proof] of [
      [checkout24, setup24, proof24],
      [checkout26, setup26, proof26],
    ]) {
      const major = proof.env.NODE_MAJOR;
      expect(checkout.with.path).toBe(proof["working-directory"]);
      expect(setup.with["node-version"]).toBe(major);
      const run = (runtime) =>
        spawnSync("bash", ["-e"], {
          encoding: "utf8",
          env: { ...proof.env, RUNNER_TEMP: "/tmp", RUNTIME: runtime },
          input: `
            node() { if [ "$1" = -p ]; then echo "$RUNTIME"; fi; }
            bun() { echo "$BUN_INSTALL_CACHE_DIR $npm_config_cache $*"; }
            ${proof.run}
          `,
        });
      const caches = `/tmp/bun-${major} /tmp/npm-${major}`;
      expect(run(major).stdout).toBe(
        `${caches} install --frozen-lockfile\n${caches} run ${command}\n`,
      );
      const wrong = run(22);
      expect(wrong.status).toBe(1);
      expect(wrong.stdout).toBe("");
    }
  });

  it("requires the two independent proof outcomes even after failure", () => {
    expect(gate.if).toBe("${{ !cancelled() }}");
    expect(gate.env).toEqual({
      NODE24: "${{ steps.proof24.outcome }}",
      NODE26: "${{ steps.proof26.outcome }}",
    });
    expect(job["continue-on-error"]).toBeUndefined();
    expect(job.steps.some((step) => step["continue-on-error"])).toBe(false);
    expect(
      job.steps
        .filter((step) => step.run && step.id)
        .map((step) => [
          step.id,
          step["working-directory"],
          step.env.NODE_MAJOR,
        ]),
    ).toEqual([
      ["proof24", "node24", 24],
      ["proof26", "node26", 26],
    ]);
  });

  it.each(["success", "failure", "", "skipped", "cancelled"])(
    "checks either leg with outcome '%s'",
    (outcome) => {
      for (const [NODE24, NODE26] of [
        [outcome, "success"],
        ["success", outcome],
      ]) {
        const result = spawnSync("bash", ["-e"], {
          env: { GITHUB_STEP_SUMMARY: "/dev/null", NODE24, NODE26 },
          input: gate.run,
        });
        expect(result.status).toBe(outcome === "success" ? 0 : 1);
      }
    },
  );
});

it("requires both verify jobs before environment approval", () => {
  expect(jobs.publish.needs).toEqual(["verify", "verify-macos"]);
  expect(jobs.publish.if).toBe("github.ref == 'refs/heads/main'");
  expect(jobs.publish.environment).toBe("npm-publish");
});

it("binds both public proofs to the single publisher and its exact target", () => {
  const mac = jobs["public-proof-macos"];
  const linux = jobs["public-proof"];
  expect(mac.needs).toBe("publish");
  expect(linux.needs).toBe("publish");
  expect(mac.env).toEqual(linux.steps.at(-1).env);
  expect(mac.env).toEqual({
    EXPECTED_CANDIDATE: "${{ needs.publish.outputs.candidate }}",
    EXPECTED_INTEGRITY: "${{ needs.publish.outputs.integrity }}",
    EXPECTED_REGISTRY: "${{ needs.publish.outputs.registry }}",
  });
});

it("rejects missing or unsuccessful public proof parents after publish", () => {
  const release = jobs["release-success"];
  expect(release.needs).toEqual([
    "publish",
    "public-proof",
    "public-proof-macos",
  ]);
  expect(release.if).toBe(
    "${{ !cancelled() && needs.publish.result == 'success' }}",
  );
  const [gate] = release.steps;
  expect(gate.env).toEqual({
    LINUX: "${{ needs.public-proof.result }}",
    MACOS: "${{ needs.public-proof-macos.result }}",
  });
  for (const status of ["success", "failure", "", "skipped", "cancelled"]) {
    for (const [LINUX, MACOS] of [
      [status, "success"],
      ["success", status],
    ]) {
      expect(
        spawnSync("bash", ["-e"], {
          env: { LINUX, MACOS },
          input: gate.run,
        }).status,
      ).toBe(status === "success" ? 0 : 1);
    }
  }
});

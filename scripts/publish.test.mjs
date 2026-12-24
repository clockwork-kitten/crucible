import { execFileSync, spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const { jobs } = JSON.parse(
  execFileSync("bun", [
    "-e",
    'console.log(JSON.stringify(Bun.YAML.parse(await Bun.file(".github/workflows/publish.yml").text())))',
  ]),
);

function caller(
  stage,
  mac,
  { cancelled = false, linux = "success", onMain = true } = {},
) {
  const verify = stage === "verify";
  const job = verify ? jobs.publish : jobs["release-success"];
  expect(job["continue-on-error"]).toBeUndefined();
  const results = new Map([
    [`${stage}-macos`, mac],
    [stage, linux],
  ]);
  if (!verify) results.set("publish", "success");
  expect(job.needs).toEqual(expect.arrayContaining([...results.keys()]));
  if (!eligible(job.if, results, cancelled, onMain)) return "skipped";
  if (verify) return "eligible"; // Never execute the publisher.
  expect(job.steps).toHaveLength(1);
  const [gate] = job.steps;
  expect(gate.if).toBeUndefined();
  return gateResult(gate, results);
}

// Model only the conditions used by Publish. Unknown expressions must fail the
// trace rather than silently inheriting the default success() condition.
function eligible(condition, results, cancelled = false, onMain = true) {
  if (!condition || condition === "github.ref == 'refs/heads/main'") {
    return (
      (!condition || onMain) &&
      !cancelled &&
      [...results.values()].every((result) => result === "success")
    );
  }
  if (condition === "${{ !cancelled() }}") return !cancelled;
  const match =
    /^\$\{\{ !cancelled\(\) && (?:steps\.(\w+)\.outcome|needs\.(publish)\.result) == 'success' \}\}$/.exec(
      condition,
    );
  if (!match) throw new Error(`Unhandled condition: ${condition}`);
  return !cancelled && results.get(match[1] ?? match[2]) === "success";
}

function gateResult(step, results) {
  expect(step["continue-on-error"]).toBeUndefined();
  const environment = new Map([["GITHUB_STEP_SUMMARY", "/dev/null"]]);
  for (const [key, expression] of Object.entries(step.env)) {
    const [, id] =
      /^\$\{\{ (?:steps|needs)\.([\w-]+)\.(?:outcome|result) \}\}$/.exec(
        expression,
      );
    environment.set(key, results.get(id) ?? "");
  }
  const { status } = spawnSync("bash", ["-e"], {
    env: Object.fromEntries(environment),
    input: step.run,
  });
  expect(status).not.toBeNull();
  return status === 0 ? "success" : "failure";
}

function traceMac(
  job,
  { fault, onMain = true, published = "success", target } = {},
) {
  const outcomes = new Map();
  const commands = [];
  const needs = new Map();
  if (job.needs) needs.set(job.needs, published);
  if (!eligible(job.if, needs, false, onMain))
    return { commands, outcomes, parent: "skipped" };
  let parent = "success";
  let runtime;
  for (const step of job.steps) {
    const active = step.if
      ? eligible(step.if, outcomes, parent === "cancelled")
      : parent === "success";
    let result = "skipped";
    if (active && step.uses) {
      if (step.with["node-version"]) runtime = step.with["node-version"];
      result = "success";
    } else if (active && step.id) {
      const injected = step.id === target ? fault : undefined;
      if (injected === "missing") continue;
      if (injected === "cancelled" || injected === "skipped") {
        result = injected;
      } else {
        expect(step.shell).toBe("bash");
        const child = spawnSync(
          "bash",
          ["--noprofile", "--norc", "-eo", "pipefail"],
          {
            encoding: "utf8",
            env: {
              ...step.env,
              FAIL: injected ?? "",
              RUNNER_TEMP: "/tmp",
              RUNTIME: injected === "runtime" ? 22 : runtime,
            },
            input: `
            node() { if [ "$1" = -p ]; then echo "$RUNTIME"; fi; }
            bun() {
              echo "$BUN_INSTALL_CACHE_DIR $npm_config_cache $*"
              if [ "$1" = "$FAIL" ]; then return 42; fi
            }
            ${step.run}
          `,
          },
        );
        expect(child.status).not.toBeNull();
        commands.push(...child.stdout.trim().split("\n").filter(Boolean));
        result = child.status === 0 ? "success" : "failure";
      }
    } else if (active) {
      result = gateResult(step, outcomes);
    }
    outcomes.set(step.id ?? step.name, result);
    if (result === "cancelled" || result === "failure") parent = result;
  }
  return { commands, outcomes, parent };
}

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

  it("selects each runtime in its own checkout", () => {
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

  function commands(major) {
    const caches = `/tmp/bun-${major} /tmp/npm-${major}`;
    return [`${caches} install --frozen-lockfile`, `${caches} run ${command}`];
  }

  it("allows the caller only after both proofs and the Linux matrix succeed", () => {
    const trace = traceMac(job);
    expect(trace.commands).toEqual([...commands(24), ...commands(26)]);
    expect(trace.parent).toBe("success");
    expect(trace.outcomes.get(gate.name)).toBe("success");
    expect(caller(stage, trace.parent)).toBe(
      stage === "verify" ? "eligible" : "success",
    );
    for (const failed of ["failure", "", "skipped", "cancelled"]) {
      expect(caller(stage, trace.parent, { linux: failed })).toBe(
        stage === "verify" ? "skipped" : "failure",
      );
    }
  });

  it.each(["install", "run", "runtime", "missing", "skipped", "cancelled"])(
    "blocks the caller for either leg: %s",
    (fault) => {
      for (const major of [24, 26]) {
        const target = `proof${major}`;
        const trace = traceMac(job, { fault, target });
        const cancelled = fault === "cancelled";
        const attempted = commands(major).slice(
          0,
          ["install", "run"].indexOf(fault) + 1,
        );
        expect(trace.commands).toEqual([
          ...(major === 26 ? commands(24) : []),
          ...attempted,
          ...(major === 24 && !cancelled ? commands(26) : []),
        ]);
        expect(trace.outcomes.get(target) ?? "missing").toBe(
          ["install", "run", "runtime"].includes(fault) ? "failure" : fault,
        );
        expect(trace.outcomes.get(gate.name)).toBe(
          cancelled ? "skipped" : "failure",
        );
        expect(trace.parent).toBe(cancelled ? "cancelled" : "failure");
        expect(caller(stage, trace.parent, { cancelled })).toBe(
          stage === "verify" || cancelled ? "skipped" : "failure",
        );
      }
    },
  );
});

it("requires both verify jobs before environment approval", () => {
  expect(jobs.publish.needs).toEqual(["verify", "verify-macos"]);
  expect(jobs.publish.if).toBe("github.ref == 'refs/heads/main'");
  expect(jobs.publish.environment).toBe("npm-publish");
  expect(traceMac(jobs["verify-macos"], { onMain: false }).parent).toBe(
    "skipped",
  );
  expect(caller("verify", "success", { onMain: false })).toBe("skipped");
});

it("binds both public proofs to the single publisher and its exact target", () => {
  const mac = jobs["public-proof-macos"];
  const linux = jobs["public-proof"];
  expect(mac.needs).toBe("publish");
  expect(linux.needs).toBe("publish");
  for (const published of ["failure", "skipped", "cancelled"]) {
    expect(traceMac(mac, { published }).parent).toBe("skipped");
  }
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
  for (const status of ["failure", "", "skipped", "cancelled"]) {
    expect(caller("public-proof", status)).not.toBe("success");
  }
});

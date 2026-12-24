import { execFileSync } from "node:child_process";

const repository = "clockwork-kitten/crucible";
const workflow = 441_389_018;
const sha = /^[a-f0-9]{40}$/;

/** Compare direct CI first attempts without changing any run or check. */
export function report(target, get = read) {
  const scope = resolveTarget(target, get);
  const pages = get(
    `actions/workflows/${workflow}/runs?event=${scope.event}&per_page=100`,
    "--paginate",
    "--slurp",
  );
  const runs = pages.flatMap((page) => page.workflow_runs);
  if (
    pages.length === 0 ||
    pages.some((page) => page.total_count !== runs.length) ||
    runs.some((run) => !Number.isSafeInteger(run.id) || run.id <= 0) ||
    new Set(runs.map((run) => run.id)).size !== runs.length
  ) {
    throw new Error("Incomplete run inventory; withholding supersession");
  }

  const direct = runs.filter(
    (run) =>
      run.repository.full_name === repository &&
      run.workflow_id === workflow &&
      run.path === ".github/workflows/ci.yml" &&
      run.event === scope.event,
  );
  const matching = direct.filter((run) =>
    scope.event === "push"
      ? `refs/heads/${run.head_branch}` === scope.ref
      : associatedPr(run) === scope.number,
  );
  const [latest, ...older] = matching.toSorted(
    (a, b) => b.run_number - a.run_number,
  );
  const snapshot = { ...scope, cancellation: "withheld", stale: [] };
  if (
    !latest ||
    !sha.test(scope.head) ||
    latest.head_sha !== scope.head ||
    latest.run_attempt !== 1 ||
    direct.some(
      (run) => !Number.isSafeInteger(run.run_number) || run.run_number <= 0,
    ) ||
    new Set(matching.map((run) => run.run_number)).size !== matching.length ||
    (scope.event === "pull_request" &&
      direct.some(
        (run) => run.run_number >= latest.run_number && !associatedPr(run),
      ))
  ) {
    return {
      ...snapshot,
      reason: "Unverified head, order, association or attempt",
    };
  }
  const stale = older
    .filter(
      (run) =>
        run.run_attempt === 1 &&
        ["in_progress", "pending", "queued"].includes(run.status) &&
        sha.test(run.head_sha) &&
        run.head_sha !== scope.head,
    )
    .map((run) => run.id);
  return { ...snapshot, latest: latest.id, stale };
}

function associatedPr(run) {
  const [pr] = run.pull_requests;
  if (
    run.pull_requests.length === 1 &&
    Number.isSafeInteger(pr.number) &&
    pr.number > 0
  ) {
    return pr.number;
  }
}

function read(path, ...flags) {
  return JSON.parse(
    execFileSync(
      "gh",
      ["api", "--method", "GET", `repos/${repository}/${path}`, ...flags],
      {
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
      },
    ),
  );
}

function resolveTarget(target, get) {
  if (target === "refs/heads/main") {
    return {
      event: "push",
      head: get("git/ref/heads/main").object.sha,
      ref: target,
    };
  }
  if (!/^[1-9]\d*$/.test(target) || !Number.isSafeInteger(Number(target))) {
    throw new Error("Expected an open PR number or refs/heads/main");
  }
  const pr = get(`pulls/${target}`);
  if (pr.state !== "open") throw new Error("Expected an open PR");
  return { event: "pull_request", head: pr.head.sha, number: Number(target) };
}

if (import.meta.main) {
  process.stdout.write(`${JSON.stringify(report(process.argv[2]))}\n`);
}

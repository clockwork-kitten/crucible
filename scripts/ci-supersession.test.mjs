import { describe, expect, it, vi } from "vitest";

import { report } from "./ci-supersession.mjs";

const head = "c".repeat(40);
const latest = {
  event: "pull_request",
  head_branch: "main",
  head_sha: head,
  id: 103,
  path: ".github/workflows/ci.yml",
  pull_requests: [{ number: 7 }],
  repository: { full_name: "clockwork-kitten/crucible" },
  run_attempt: 1,
  run_number: 3,
  status: "pending",
  workflow_id: 441_389_018,
};
const old = { ...latest, head_sha: "a".repeat(40), id: 101, run_number: 1 };

function inspect(runs, target = "7", total = runs.length) {
  const push = target === "refs/heads/main";
  const get = vi
    .fn()
    .mockReturnValueOnce(
      push ? { object: { sha: head } } : { head: { sha: head }, state: "open" },
    )
    .mockReturnValueOnce(
      runs.map((run) => ({ total_count: total, workflow_runs: [run] })),
    );
  const result = report(target, get);
  expect(get.mock.calls).toEqual([
    [push ? "git/ref/heads/main" : "pulls/7"],
    [
      `actions/workflows/441389018/runs?event=${push ? "push" : "pull_request"}&per_page=100`,
      "--paginate",
      "--slurp",
    ],
  ]);
  return result;
}

describe("read-only CI supersession", () => {
  it("orders rapid updates by run number across pages, not arrival", () => {
    expect(
      inspect([
        old,
        latest,
        { ...old, id: 102, run_number: 2, status: "in_progress" },
      ]),
    ).toMatchObject({
      cancellation: "withheld",
      latest: 103,
      stale: [102, 101],
    });
  });

  it("separates main pushes from other refs and PRs on main", () => {
    const push = { ...old, event: "push", status: "queued" };
    expect(
      inspect(
        [
          push,
          { ...latest, event: "push" },
          { ...push, head_branch: "other", id: 104, run_number: 4 },
          { ...old, id: 105 },
        ],
        "refs/heads/main",
      ).stale,
    ).toEqual([101]);
    expect(() => report("refs/tags/main", vi.fn())).toThrow(/open PR number/);
  });

  it.each([
    { event: "push" },
    { event: "workflow_dispatch" },
    { event: "workflow_call" },
    { path: ".github/workflows/publish.yml" },
    { workflow_id: 123 },
    { repository: { full_name: "other/crucible" } },
    { pull_requests: [{ number: 8 }] },
    { pull_requests: [] },
    { status: "waiting" },
    { status: "completed" },
    { head_sha: head },
    { run_attempt: 2 },
    { run_attempt: 4, status: "in_progress" },
  ])("ignores out-of-scope or protected work: %j", (change) => {
    expect(inspect([{ ...old, ...change }, latest])).toMatchObject({
      latest: 103,
      stale: [],
    });
  });

  it.each([
    { head_sha: old.head_sha },
    { run_attempt: 2 },
    { run_number: 3 },
    { pull_requests: [] },
    { pull_requests: [{ number: 7 }, { number: 8 }] },
  ])("withholds on delayed or uncertain newest work: %j", (change) => {
    expect(
      inspect([old, latest, { ...latest, id: 104, run_number: 4, ...change }]),
    ).toMatchObject({
      reason: expect.stringContaining("Unverified"),
      stale: [],
    });
  });

  it("stops on incomplete or overlapping pages and closed PRs", () => {
    expect(() => inspect([old, latest], "7", 3)).toThrow(/Incomplete/);
    expect(() => inspect([old, old, latest])).toThrow(/Incomplete/);
    expect(() => report("7", () => ({ state: "closed" }))).toThrow(/open PR/);
  });
});

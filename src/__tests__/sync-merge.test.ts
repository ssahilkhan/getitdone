import { compareVersions, fromServerRow, isValidRecord, nextCursor, planMerge, shouldApplyRemote, toServerRow } from "../lib/sync-merge";
import { parseBackup, buildBackup } from "../lib/google-drive-backup";
import type { StoredRecord } from "../lib/indexeddb-persistence";

const blob = (c: string) => ({ n: "n", c, k: "dev" });
const rec = (id: string, updatedAt: number, c = "x", extra: Partial<StoredRecord> = {}): StoredRecord => ({
  id, kind: "note", enc: blob(c), updatedAt, ...extra,
});
const tomb = (id: string, updatedAt: number): StoredRecord => ({ id, kind: "note", updatedAt, deleted: true });

describe("compareVersions / shouldApplyRemote", () => {
  test("latest updatedAt wins", () => {
    expect(compareVersions(rec("a", 2), rec("a", 1))).toBe(1);
    expect(compareVersions(rec("a", 1), rec("a", 2))).toBe(-1);
    expect(shouldApplyRemote(rec("a", 1), rec("a", 2))).toBe(true);
    expect(shouldApplyRemote(rec("a", 2), rec("a", 1))).toBe(false);
  });
  test("identical is not re-applied", () => {
    expect(shouldApplyRemote(rec("a", 5, "same"), rec("a", 5, "same"))).toBe(false);
  });
  test("tie-break is deterministic and antisymmetric", () => {
    const a = rec("a", 5, "aaa");
    const b = rec("a", 5, "bbb");
    expect(compareVersions(a, b)).toBe(-compareVersions(b, a));
    expect(compareVersions(a, b)).not.toBe(0);
    expect(compareVersions(tomb("a", 5), a)).toBe(1);
  });
  test("missing local applies", () => {
    expect(shouldApplyRemote(null, rec("a", 1))).toBe(true);
  });
});

describe("planMerge", () => {
  test("applies only newer remote, tombstones propagate", () => {
    const local = [rec("a", 10), rec("b", 10), rec("c", 10)];
    const remote = [rec("a", 5), rec("b", 20, "new"), tomb("c", 11), rec("d", 1)];
    const plan = planMerge(local, remote);
    expect(plan.apply.map((r) => r.id).sort()).toEqual(["b", "c", "d"]);
    expect(plan.apply.find((r) => r.id === "c")?.deleted).toBe(true);
    expect(plan.skipped).toBe(1);
  });
  test("local tombstone beats older remote edit", () => {
    expect(planMerge([tomb("a", 10)], [rec("a", 9)]).apply).toEqual([]);
  });
  test("counts and skips malformed rows", () => {
    const plan = planMerge([], [{ id: 1 }, null, rec("a", 1), { ...rec("b", 1), kind: "evil" }]);
    expect(plan.apply).toHaveLength(1);
    expect(plan.invalid).toBe(3);
  });
  test("duplicate remote ids collapse to best", () => {
    const plan = planMerge([], [rec("a", 1), rec("a", 3, "z"), rec("a", 2)]);
    expect(plan.apply).toHaveLength(1);
    expect(plan.apply[0].updatedAt).toBe(3);
  });
  test("is order independent (convergence)", () => {
    const v = [rec("a", 5, "aaa"), rec("a", 5, "bbb")];
    const p1 = planMerge([v[0]], [v[1]]).apply.length ? v[1] : v[0];
    const p2 = planMerge([v[1]], [v[0]]).apply.length ? v[0] : v[1];
    expect(p1).toEqual(p2);
  });
});

describe("validation + server rows", () => {
  test("isValidRecord", () => {
    expect(isValidRecord(rec("a", 1))).toBe(true);
    expect(isValidRecord(tomb("a", 1))).toBe(true);
    expect(isValidRecord({ id: "a", kind: "note", updatedAt: 1 })).toBe(false); // live without enc
    expect(isValidRecord({ ...rec("a", 1), updatedAt: NaN })).toBe(false);
    expect(isValidRecord({ ...rec("a", 1), enc: { n: 1 } })).toBe(false);
  });
  test("server row roundtrip, bigint as string", () => {
    const r = rec("a", 123);
    const row = { ...toServerRow(r), updated_at: "123" };
    expect(fromServerRow(row)).toEqual(r);
    const t = tomb("b", 9);
    expect(fromServerRow({ ...toServerRow(t) })).toEqual(t);
    expect(fromServerRow({ id: "x" })).toBeNull();
  });
  test("nextCursor", () => {
    expect(nextCursor(5, [{ synced_at: 3 }, { synced_at: "9" }, {}])).toBe(9);
    expect(nextCursor(5, [])).toBe(5);
  });
});

describe("backup payload validation", () => {
  test("accepts a valid backup and refuses malformed ones", () => {
    const ok = buildBackup([rec("a", 1), tomb("b", 2)], null, 1);
    expect(parseBackup(JSON.parse(JSON.stringify(ok))).records).toHaveLength(2);
    expect(() => parseBackup(null)).toThrow();
    expect(() => parseBackup({ ...ok, app: "other" })).toThrow();
    expect(() => parseBackup({ ...ok, version: 99 })).toThrow();
    expect(() => parseBackup({ ...ok, records: "x" })).toThrow();
    expect(() => parseBackup({ ...ok, records: [rec("a", 1), { id: "z" }] })).toThrow();
    expect(() => parseBackup({ ...ok, keyring: { v: 1 } })).toThrow();
  });
});

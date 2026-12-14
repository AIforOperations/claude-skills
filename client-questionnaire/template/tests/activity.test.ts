import { describe, expect, it } from "vitest";
import { activityOf, describeEvent, emptyDocument, MAX_EVENTS, parseDocument, recordActivity, recordAnswered } from "@/lib/answers";
import { flatFields } from "@/content/questions";

const t0 = new Date("2026-09-28T09:00:00Z");
const t1 = new Date("2026-09-28T10:00:00Z");
const text = flatFields.find((f) => f.kind !== "toggle")!.id;

describe("activity", () => {
  it("counts visits, keeps the first seen and logs the sign-in", () => {
    const d = recordActivity(recordActivity(emptyDocument(), "opened", t0), "opened", t1);
    const a = activityOf(d);
    expect(a.visits).toBe(2);
    expect(a.firstSeen).toBe(t0.toISOString());
    expect(a.lastOpened).toBe(t1.toISOString());
    expect(a.events[0]).toEqual({ at: t1.toISOString(), kind: "opened" });
  });

  it("seen moves lastActive without an event; pdf adds one", () => {
    const seen = recordActivity(emptyDocument(), "seen", t0);
    expect(activityOf(seen).lastActive).toBe(t0.toISOString());
    expect(activityOf(seen).events).toEqual([]);
    const pdf = recordActivity(seen, "pdf", t1);
    expect(activityOf(pdf).events[0].kind).toBe("pdf");
  });

  it("merges repeated edits of one field inside ten minutes", () => {
    let d = recordAnswered(emptyDocument(), { [text]: "a" }, t0);
    d = recordAnswered(d, { [text]: "ab" }, new Date(t0.getTime() + 60_000));
    expect(activityOf(d).events).toHaveLength(1);
    d = recordAnswered(d, { [text]: "abc" }, new Date(t0.getTime() + 11 * 60_000));
    expect(activityOf(d).events).toHaveLength(2);
    expect(describeEvent(activityOf(d).events[0])).toContain(":");
  });

  it("caps the list", () => {
    let d = emptyDocument();
    for (let i = 0; i < MAX_EVENTS + 5; i++) d = recordActivity(d, "pdf", new Date(t0.getTime() + i * 1000));
    expect(activityOf(d).events).toHaveLength(MAX_EVENTS);
  });

  it("round-trips through parseDocument and leaves old documents untouched", () => {
    expect(parseDocument({ version: 1, updatedAt: null, values: {} })).toEqual({ version: 1, updatedAt: null, values: {} });
    const d = recordAnswered(recordActivity(emptyDocument(), "opened", t0), { [text]: "a" }, t1);
    expect(parseDocument(JSON.parse(JSON.stringify(d)))).toEqual(d);
  });
});

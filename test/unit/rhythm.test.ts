import { describe, expect, it } from "vitest";
import { Rhythm } from "../../src/explore/rhythm.js";

/** Opens pages that send one request right away and one more after a pause. */
function visit(rhythm: Rhythm, pages: number, pause: number): void {
  for (let i = 0; i < pages; i++) {
    const start = i * 10_000;
    rhythm.begin(start, "page");
    rhythm.started(start, "GET /");
    rhythm.finished(start + 50);
    rhythm.started(start + 50 + pause, "GET /api/me");
    rhythm.finished(start + 100 + pause);
  }
}

describe("deciding when a page is finished", () => {
  it("takes its time on the first three pages, then is quick for a quick app", () => {
    const rhythm = new Rhythm();
    visit(rhythm, 3, 5);
    expect(rhythm.quiet).toBe(1200);
    visit(rhythm, 1, 5);
    expect(rhythm.quiet).toBe(250);
  });
  it("doesn't wait that long after a click, because slow starts happen when a page opens", () => {
    const rhythm = new Rhythm();
    rhythm.begin(0, "page");
    expect(rhythm.quiet).toBe(1200);
    rhythm.begin(5000, "click");
    expect(rhythm.quiet).toBe(250);
  });
  it("waits longer for an app that pauses before it starts, and never longer than three seconds", () => {
    const slow = new Rhythm();
    visit(slow, 5, 600);
    expect(slow.quiet).toBe(1000);
    const slower = new Rhythm();
    visit(slower, 5, 2900);
    expect(slower.quiet).toBe(3000);
  });
  it("ignores background polling", () => {
    const rhythm = new Rhythm();
    visit(rhythm, 4, 5);
    const start = 50_000;
    rhythm.begin(start, "page");
    const counted = [0, 1000, 2000, 3000].map((after) => rhythm.started(start + after, "GET /api/unread"));
    expect(counted).toEqual([true, true, false, false]);
    expect(rhythm.isQuiet(start + 3001)).toBe(true); // polling every second never keeps the page busy
    expect(rhythm.quiet).toBe(250);
  });
  it("is quiet only after nothing happened for long enough", () => {
    const rhythm = new Rhythm();
    visit(rhythm, 4, 5);
    rhythm.begin(90_000, "click");
    expect(rhythm.isQuiet(90_200)).toBe(false);
    expect(rhythm.isQuiet(90_250)).toBe(true);
  });
});

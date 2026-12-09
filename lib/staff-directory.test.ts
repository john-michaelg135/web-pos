import { afterEach, describe, expect, it, vi } from "vitest";
import { readStaffDirectory } from "./staff-directory";

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

describe("readStaffDirectory (api-pos#84)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shares one request between identical reads still waiting, kept apart per person", async () => {
    const fetchMock = vi.fn(async () => ok({ users: [{ authUserId: "u1", locations: [] }] }));
    vi.stubGlobal("fetch", fetchMock);

    const [a, b, c] = await Promise.all([
      readStaffDirectory({ who: "ana" }),
      readStaffDirectory({ who: "ana" }),
      readStaffDirectory({ who: "ben" }),
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(a).toHaveLength(1);
    expect(b).toBe(a);
    expect(c).toHaveLength(1);
  });

  it("rejects when the directory can't be read, instead of answering with no staff", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ message: "Directory down" }), { status: 503 })));
    await expect(readStaffDirectory({ who: "ana" })).rejects.toThrow("Directory down");
  });

  it("answers an empty roster as an empty list", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({ users: [] })));
    await expect(readStaffDirectory({ who: "ana" })).resolves.toEqual([]);
  });
});

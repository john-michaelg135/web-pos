import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { guard } from "@/lib/portal/guard";
import { legacyHostRedirect } from "@/lib/portal/legacy-host";

const NEW_URL = "https://pos.brenraphaels.tech";
const OLD_HOST = "web-pos-alpha-vert.vercel.app";

function request(path: string, host: string, method = "GET") {
  return new NextRequest(`https://${host}${path}`, { method, headers: { host } });
}

beforeEach(() => {
  vi.stubEnv("POS_APP_URL", `${NEW_URL}/`);
  vi.stubEnv("POS_LEGACY_HOSTS", ` ${OLD_HOST.toUpperCase()} `);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("legacy host redirect", () => {
  it("moves a page on the old host to the same path and query on the public origin", () => {
    const response = legacyHostRedirect(request("/sales?tab=today", OLD_HOST));
    expect(response?.status).toBe(308);
    expect(response?.headers.get("location")).toBe(`${NEW_URL}/sales?tab=today`);
  });

  it("ignores a port on the old host", () => {
    expect(legacyHostRedirect(request("/", `${OLD_HOST}:443`))?.status).toBe(308);
  });

  it("leaves the public host and unknown hosts alone", () => {
    expect(legacyHostRedirect(request("/sales", "pos.brenraphaels.tech"))).toBeNull();
    expect(legacyHostRedirect(request("/", "web-pos-git-x.vercel.app"))).toBeNull();
  });

  it("never moves API calls or the api-pos proxy, so other systems keep calling the old host", () => {
    expect(legacyHostRedirect(request("/api/portal/callback?code=c&state=s", OLD_HOST))).toBeNull();
    expect(legacyHostRedirect(request("/api/creoms/online-sales", OLD_HOST, "POST"))).toBeNull();
    expect(legacyHostRedirect(request("/api-pos/products", OLD_HOST))).toBeNull();
    expect(legacyHostRedirect(request("/api-pos", OLD_HOST))).toBeNull();
  });

  it("moves the sign-in start, so the handoff cookie and the Portal callback share one host", () => {
    expect(legacyHostRedirect(request("/api/portal/login?returnTo=%2F", OLD_HOST))?.headers.get("location")).toBe(
      `${NEW_URL}/api/portal/login?returnTo=%2F`,
    );
  });

  it("moves only reads: a form post on the old host is left alone", () => {
    expect(legacyHostRedirect(request("/sales", OLD_HOST, "POST"))).toBeNull();
    expect(legacyHostRedirect(request("/sales", OLD_HOST, "HEAD"))?.status).toBe(308);
  });

  it("does nothing when no legacy host is configured", () => {
    vi.stubEnv("POS_LEGACY_HOSTS", "");
    expect(legacyHostRedirect(request("/", OLD_HOST))).toBeNull();
  });

  it("never redirects to itself when the public origin is also listed as legacy", () => {
    vi.stubEnv("POS_LEGACY_HOSTS", "pos.brenraphaels.tech");
    expect(legacyHostRedirect(request("/", "pos.brenraphaels.tech"))).toBeNull();
  });
});

describe("guard", () => {
  it("moves an old-host page before asking the Portal about the session", async () => {
    const response = await guard(request("/sales", OLD_HOST));
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe(`${NEW_URL}/sales`);
  });

  it("moves the old-host sign-in start, which is otherwise an open API path", async () => {
    const response = await guard(request("/api/portal/login?returnTo=%2F", OLD_HOST));
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe(`${NEW_URL}/api/portal/login?returnTo=%2F`);
  });

  it("still lets old-host API calls through", async () => {
    const response = await guard(request("/api/creoms/online-sales", OLD_HOST, "POST"));
    expect(response.status).toBe(200);
  });
});

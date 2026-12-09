import { NextResponse, type NextRequest } from "next/server";

import { SESSION_COOKIE } from "./config";

const DEFAULT_API_POS_URL = "http://localhost:5005";

export async function proxyApiPos(
  request: NextRequest,
  path: string,
  method: "GET" | "POST" | "PUT" | "DELETE",
) {
  const handle = request.cookies.get(SESSION_COOKIE)?.value;
  if (!handle) {
    return NextResponse.json({ message: "A valid POS session is required." }, { status: 401 });
  }

  const baseUrl = (process.env.API_POS_URL ?? DEFAULT_API_POS_URL).replace(/\/+$/, "");
  const headers = new Headers({
    cookie: `${SESSION_COOKIE}=${encodeURIComponent(handle)}`,
  });
  let body: string | undefined;
  const timeoutSignal = AbortSignal.timeout(20_000);
  const signal = AbortSignal.any([request.signal, timeoutSignal]);

  if (method === "POST" || method === "PUT") {
    headers.set("content-type", request.headers.get("content-type") ?? "application/json");
    body = await request.text();
    // api-pos issue #66: the terminal's operation key, so a retry gets the recorded decision.
    const operationKey = request.headers.get("idempotency-key");
    if (operationKey && /^[A-Za-z0-9-]{1,100}$/.test(operationKey)) headers.set("idempotency-key", operationKey);
  }

  try {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body,
      cache: "no-store",
      signal,
    });
    const responseHeaders = new Headers({
      "cache-control": "no-store",
    });
    const contentType = response.headers.get("content-type");
    if (contentType) responseHeaders.set("content-type", contentType);
    // How long a throttled request should wait, whether an answer is a recorded replay, where
    // api-pos spent its time (Server-Timing, issue #68: shown in DevTools → Network → Timing), and
    // what HRMS did with a staff reassignment (X-Hrms-Sync, X-Hrms-Outcome).
    for (const name of ["retry-after", "idempotent-replayed", "server-timing", "x-hrms-sync", "x-hrms-outcome"]) {
      const value = response.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }

    return new NextResponse(response.body, {
      status: response.status,
      headers: responseHeaders,
    });
  } catch (error) {
    console.error(
      "api-pos proxy request failed:",
      error instanceof Error ? error.name : "unknown error",
    );
    if (timeoutSignal.aborted) {
      return NextResponse.json(
        { message: "The POS API did not respond in time. Please try again." },
        { status: 504 },
      );
    }
    return NextResponse.json(
      { message: "The POS API is temporarily unavailable." },
      { status: 503 },
    );
  }
}

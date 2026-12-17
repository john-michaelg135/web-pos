export { guard as proxy } from "@/lib/portal/guard";

export const config = {
  matcher: [
    /*
     * Match all paths except:
     * - _next/static (static files)
     * - _next/image (image optimization)
     * - favicon.ico
     * - vendor (third-party static files such as the QR decoder's .wasm, issue #168)
     */
    "/((?!_next/static|_next/image|favicon.ico|vendor/).*)",
  ],
};

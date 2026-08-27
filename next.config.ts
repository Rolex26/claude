import type { NextConfig } from "next";

/**
 * Static security headers live here so they also cover `_next/static` assets,
 * which `src/proxy.ts` deliberately excludes from its matcher. The nonce-based
 * Content-Security-Policy is NOT here — it must be generated per request, so it
 * lives in `src/proxy.ts`. Two files, one reason: nonce freshness.
 *
 * §10 requires `frame-ancestors 'none'`, `object-src 'none'` and `base-uri
 * 'self'`; those are CSP directives and are set in proxy.ts alongside the nonce.
 */
const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-DNS-Prefetch-Control", value: "off" },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  /**
   * A waiting-room kiosk needs the microphone and the camera and nothing else.
   * Denying the rest shrinks the attack surface on a shared, unattended device.
   */
  {
    key: "Permissions-Policy",
    value: [
      "camera=(self)",
      "microphone=(self)",
      "geolocation=()",
      "payment=()",
      "usb=()",
      "bluetooth=()",
      "serial=()",
      "hid=()",
      "idle-detection=()",
      "browsing-topics=()",
    ].join(", "),
  },
  // Isolate the kiosk origin from any cross-origin window handle.
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  // §3: Server Components are the default; nothing here opts out of that.
  reactStrictMode: true,

  // Never advertise the framework version to a hospital network scanner.
  poweredByHeader: false,

  /**
   * Next 16 stable (was experimental.typedRoutes). This is what makes
   * `PageProps<'/doctor/[intakeId]'>` type-check, and it is why `pnpm typecheck`
   * runs `next typegen` first — on a clean clone `.next/types` does not exist yet.
   */
  typedRoutes: true,

  // Required by Dockerfile — copies only the traced server bundle.
  output: "standalone",

  /**
   * Native/long-lived Node packages must not be bundled into the server chunk.
   * postgres + ioredis hold sockets; tesseract.js ships a WASM binary.
   *
   * The two PGlite entries are the development stand-in database from
   * `src/lib/dev-store/`. They are devDependencies, imported dynamically and never
   * evaluated in production — listing them here keeps the bundler from trying to
   * trace a WASM PostgreSQL through its module graph in the first place.
   */
  serverExternalPackages: [
    "postgres",
    "ioredis",
    "bullmq",
    "tesseract.js",
    "@electric-sql/pglite",
    "@electric-sql/pglite-socket",
  ],

  images: {
    // §10: every image AVIF or WebP.
    formats: ["image/avif", "image/webp"],
    // Everything we serve is first-party (scanned documents come from MinIO
    // through a presigned URL and are rendered as <img>, not next/image).
    remotePatterns: [],
  },

  async headers() {
    return [{ source: "/(.*)", headers: SECURITY_HEADERS }];
  },
};

export default nextConfig;

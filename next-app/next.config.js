import { withPayload } from "@payloadcms/next/withPayload";
import path from "path";
import { fileURLToPath } from "url";

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  // The matrikel guide and the handbook are read from disk outside public/ (they are not public).
  outputFileTracingIncludes: {
    "/stamboken/handbok": ["./content/handbok/**/*"],
    "/stamboken/handbok/bild/[name]": ["./content/handbok/**/*"],
    "/medlem/guide": ["./content/matrikel-guide/**/*"],
    "/medlem/guide/bild/[name]": ["./content/matrikel-guide/**/*"],
  },
  transpilePackages: ["react-easy-crop"],
  experimental: {
    // Intyg uploads go through a Server Action. Next.js only has this limit
    // globally (no per-action setting), so nginx scopes it: 50 MiB on
    // /stamboken/inskick/ny, 26 MiB on the other upload pages (arsrapport,
    // individ, /rapport), 10 MiB on everything else. Flask enforces the real limits per endpoint, and the
    // upload form keeps the files to 48 MB.
    serverActions: { bodySizeLimit: "50mb" },
    // The middleware (src/middleware.ts) runs on /stamboken/*, where those
    // actions post, and Next.js buffers only 10 MB of a body for it by default.
    proxyClientMaxBodySize: "50mb",
    optimizePackageImports: ["@mui/material", "@mui/icons-material"],
  },
  // The buyer's erase link carries its token in the fragment, which no server
  // sees; the page is never cached nor named in a referrer either.
  async headers() {
    return [
      {
        source: "/kopare/:path*",
        headers: [
          { key: "Cache-Control", value: "no-store" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
  async rewrites() {
    const apiUrl = process.env.API_INTERNAL_URL || "http://localhost:9090";
    return [
      {
        source: "/api/:path*",
        destination: `${apiUrl}/api/:path*`,
      },
    ];
  },
  turbopack: {
    rules: {
      "*.svg": {
        loaders: [
          {
            loader: "@svgr/webpack",
            options: {
              svgoConfig: {
                plugins: [
                  {
                    name: "preset-default",
                    params: {
                      overrides: {
                        removeViewBox: false,
                      },
                    },
                  },
                ],
              },
            },
          },
        ],
        as: "*.js",
      },
    },
  },
};

export default withPayload(nextConfig);

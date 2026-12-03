import type { NextConfig } from "next";
import { withWorkflow } from "workflow/next";

const nextConfig: NextConfig = {
  // ffmpeg-static ships a native binary: keep it out of the bundle and make sure it is deployed.
  serverExternalPackages: ["ffmpeg-static"],
  outputFileTracingIncludes: {
    "/**": ["./node_modules/ffmpeg-static/ffmpeg"],
  },
  images: { unoptimized: true },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default withWorkflow(nextConfig);

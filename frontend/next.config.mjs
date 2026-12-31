/** @type {import('next').NextConfig} */
const isProd = process.env.NODE_ENV === "production";
const repositoryName = "AegisPact.AI";
const basePath =
  process.env.NEXT_PUBLIC_BASE_PATH !== undefined
    ? process.env.NEXT_PUBLIC_BASE_PATH
    : isProd
      ? `/${repositoryName}`
      : "";

const nextConfig = {
  output: "export",
  trailingSlash: true,
  images: {
    unoptimized: true,
  },
  // Apply basePath and assetPrefix in GitHub Pages builds unless overridden via NEXT_PUBLIC_BASE_PATH.
  // This allows local dev and Docker builds to run prefix-free on /.
  basePath,
  assetPrefix: basePath ? `${basePath}/` : "",
};

export default nextConfig;

/** @type {import('next').NextConfig} */
export default {
  poweredByHeader: false,
  // This example sits inside another project, so Next.js is told where it starts.
  turbopack: { root: import.meta.dirname },
};

import type { MetadataRoute } from "next";

/** Lets a phone add the app to its home screen, where it opens at the clock-in page. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Site Pulse by Clarity E&C",
    short_name: "Site Pulse",
    description: "Construction manpower attendance and verification",
    start_url: "/worker",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}

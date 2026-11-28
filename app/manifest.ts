import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Darshana Optical, Harur",
    short_name: "Darshana Optical",
    description: "Eye tests, prescription glasses, frames, progressive lenses and sunglasses in Harur.",
    start_url: "/",
    display: "browser",
    background_color: "#ffffff",
    theme_color: "#0b0d12",
    icons: [{ src: "/favicon.ico", sizes: "any", type: "image/x-icon" }],
  };
}

import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api/", "/admin/", "/api-docs"],
      },
    ],
    sitemap: "https://www.darshanaoptical.com/sitemap.xml",
    host: "https://www.darshanaoptical.com",
  };
}

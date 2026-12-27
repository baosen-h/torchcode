import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/problems", "/study-plans", "/projects", "/architecture", "/lounge"],
        disallow: ["/api/", "/login", "/me", "/wishlist", "/environments", "/documents"],
      },
    ],
  };
}

import type { MetadataRoute } from "next";
import { sitemapLandingPages } from "@/lib/marketing/landing-pages";

const BASE = "https://influrios.com";
const PAGES = ["/", "/discover", "/categories", "/collaboration", "/business", "/pricing", "/faq", "/trust", "/card", "/legal", "/signup", "/login", "/get-your-card", "/collab-ideas", "/campaign-brief", "/global-collab"];

// Read on each request, so a landing page shows here as soon as it is published (and leaves when turned off).
export const dynamic = "force-dynamic";

/** Static public pages, plus the live landing pages made in Marketing > Landing pages. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const fixed: MetadataRoute.Sitemap = PAGES.map((path) => ({ url: `${BASE}${path}`, changeFrequency: "weekly", priority: path === "/" ? 1 : 0.6 }));
  const landing = await sitemapLandingPages();
  return [...fixed, ...landing.map((page) => ({ url: `${BASE}${page.path}`, lastModified: page.updatedAt, changeFrequency: "weekly" as const, priority: 0.6 }))];
}

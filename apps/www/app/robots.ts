import type { MetadataRoute } from "next";
import { isIndexableDeployment, siteBrand } from "@/site";

export default function robots(): MetadataRoute.Robots {
  return {
    // Crawlers must be able to read the archive and non-production noindex tags.
    rules: { userAgent: "*", allow: "/" },
    sitemap: isIndexableDeployment ? `${siteBrand.siteUrl}/sitemap.xml` : undefined,
  };
}

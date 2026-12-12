import type { MetadataRoute } from "next";
import { isIndexableDeployment, siteBrand, siteNavigation } from "@/site";

export default function sitemap(): MetadataRoute.Sitemap {
  if (!isIndexableDeployment) return [];

  return siteNavigation.map(({ href }) => ({ url: new URL(href, siteBrand.siteUrl).href }));
}

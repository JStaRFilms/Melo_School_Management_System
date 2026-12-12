import type { Metadata } from "next";
import Link from "next/link";
import { noIndexRobots } from "@/site";
import { SiteFooter, SiteHeader } from "./archive-ui";
import { CapabilityComposition } from "./landing/capability-composition";
import { ExpansionStory } from "./landing/expansion-story";
import { FinalCta } from "./landing/final-cta";
import { FramedReveal } from "./landing/framed-reveal";
import { ProofBand } from "./landing/proof-band";
import { WovenLightHero } from "./ui/woven-light-hero";
import styles from "./archive.module.css";

export const metadata: Metadata = {
  title: "Archived homepage",
  description: "An earlier version of the Melo homepage.",
  robots: noIndexRobots,
};

export default function ArchivedHomepage() {
  return (
    <div className={styles.archive}>
      <aside className="relative z-[60] bg-archive-paper px-4 py-2 text-center text-sm text-archive-stone">
        <strong>Archived homepage.</strong>{" "}
        <Link href="/" className="underline">Go to the current Melo site</Link>
      </aside>
      <SiteHeader />
      <main>
        <WovenLightHero />
        <FramedReveal />
        <ExpansionStory />
        <ProofBand />
        <CapabilityComposition />
        <FinalCta />
      </main>
      <SiteFooter />
    </div>
  );
}

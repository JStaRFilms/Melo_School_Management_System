import Image from "next/image";
import Link from "next/link";
import { cn } from "@/cn";

export function MeloWordmark({ className, onClick }: { className?: string; onClick?: () => void }) {
  return (
    <Link
      href="/"
      aria-label="Melo home"
      onClick={onClick}
      className={cn("inline-flex min-h-11 items-center gap-[9px] whitespace-nowrap text-[26px] font-extrabold leading-none tracking-[-0.06em] [font-family:Manrope,system-ui,sans-serif] max-[900px]:gap-1.5 max-[900px]:text-[21px]", className)}
    >
      <Image src="/melo-favicon.png" width={32} height={32} alt="" className="shrink-0 rounded-[7px] max-[900px]:size-6" />
      Melo
    </Link>
  );
}

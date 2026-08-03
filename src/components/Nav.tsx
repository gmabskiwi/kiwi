"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const LINKS = [
  { href: "/", label: "Overview" },
  { href: "/mining", label: "Mining" },
  { href: "/profit-and-loss", label: "Profit & Loss" },
  { href: "/nfts", label: "NFTs" },
  { href: "/derp", label: "DERP Inventory" },
  { href: "/transactions", label: "Transactions" },
  { href: "/scenarios", label: "Scenarios" },
  { href: "/recommendations", label: "Recommendations" },
  { href: "/contracts", label: "Contract Registry" },
  { href: "/settings", label: "Settings & Data Quality" },
] as const;

export function Nav(): React.JSX.Element {
  const pathname = usePathname();
  return (
    <nav className="flex flex-col gap-0.5">
      {LINKS.map((link) => {
        const active =
          link.href === "/" ? pathname === "/" : pathname.startsWith(link.href);
        return (
          <Link
            key={link.href}
            href={link.href}
            className={cn(
              "rounded px-3 py-1.5 text-xs transition-colors",
              active
                ? "bg-ore-500/10 font-medium text-ore-400"
                : "text-terminal-400 hover:bg-terminal-800/60 hover:text-terminal-200",
            )}
          >
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}

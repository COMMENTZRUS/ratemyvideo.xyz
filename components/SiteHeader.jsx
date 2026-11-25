"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV_LINKS = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/discover", label: "Discover" },
  { href: "/demo", label: "Demo" },
];

export function SiteHeader({ rightSlot = null }) {
  const pathname = usePathname();
  return (
    <nav className="nav-top" aria-label="Primary navigation">
      <Link href="/" className="nav-brand">
        ratemyvideo.xyz
      </Link>
      <div className="nav-links">
        {NAV_LINKS.map((item) => {
          const active = pathname === item.href || (item.href !== "/" && pathname?.startsWith(item.href));
          return (
            <Link
              key={item.href}
              href={item.href}
              className={active ? "nav-link nav-link--active" : "nav-link"}
            >
              {item.label}
            </Link>
          );
        })}
        {rightSlot}
      </div>
    </nav>
  );
}

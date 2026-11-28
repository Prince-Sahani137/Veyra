import type { LucideIcon } from "lucide-react";
import { NavLink } from "react-router-dom";

import { cn } from "@/utils/cn";

interface NavItemProps {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  collapsed?: boolean;
}

export function NavItem({ to, label, icon: Icon, end, collapsed = false }: NavItemProps) {
  return (
    <NavLink
      to={to}
      end={end}
      title={collapsed ? label : undefined}
      className={({ isActive }) =>
        cn(
          "group relative flex h-9 items-center gap-3 rounded-lg px-2.5 text-[13px] transition-colors duration-150",
          isActive
            ? "bg-white/[0.07] text-ink"
            : "text-ink-2 hover:bg-white/[0.04] hover:text-ink",
          collapsed && "justify-center px-0",
        )
      }
    >
      {({ isActive }) => (
        <>
          <span
            className={cn(
              "absolute left-0 top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-full bg-accent transition-opacity",
              isActive ? "opacity-100" : "opacity-0",
            )}
            aria-hidden
          />
          <Icon
            size={17}
            strokeWidth={1.75}
            className={cn(
              "shrink-0 transition-colors",
              isActive ? "text-accent" : "text-ink-3 group-hover:text-ink-2",
            )}
            aria-hidden
          />
          {!collapsed && <span className="truncate">{label}</span>}
        </>
      )}
    </NavLink>
  );
}

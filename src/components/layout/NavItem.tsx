import type { LucideIcon } from "lucide-react";
import { NavLink } from "react-router-dom";

import { Tooltip } from "@/components/common/Tooltip";
import { cn } from "@/utils/cn";

interface NavItemProps {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  collapsed?: boolean;
}

export function NavItem({ to, label, icon: Icon, end, collapsed = false }: NavItemProps) {
  const link = (
    <NavLink
      to={to}
      end={end}
      aria-label={label}
      className={({ isActive }) =>
        cn(
          "group relative flex h-9 items-center gap-2.5 rounded-[7px] px-3 text-[13px] font-medium transition-colors duration-150",
          isActive
            ? "bg-nav-active text-ink"
            : "text-ink-2 hover:bg-hover hover:text-ink",
          collapsed && "justify-center px-0",
        )
      }
    >
      {({ isActive }) => (
        <>
          <Icon
            size={17}
            strokeWidth={1.6}
            className={cn(
              "shrink-0 transition-colors",
              isActive ? "text-ink" : "text-ink-3 group-hover:text-ink-2",
            )}
            aria-hidden
          />
          {!collapsed && <span className="truncate">{label}</span>}
          <span
            className={cn(
              "absolute left-0 top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-full bg-ink transition-opacity",
              isActive ? "opacity-100" : "opacity-0",
            )}
            aria-hidden
          />
        </>
      )}
    </NavLink>
  );

  return collapsed ? (
    <Tooltip label={label} side="right">
      {link}
    </Tooltip>
  ) : (
    link
  );
}

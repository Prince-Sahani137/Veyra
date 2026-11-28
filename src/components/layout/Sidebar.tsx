import {
  Clock3,
  Compass,
  Disc3,
  Heart,
  Home,
  Library,
  ListMusic,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Users,
  type LucideIcon,
} from "lucide-react";

import { NavItem } from "@/components/layout/NavItem";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useUiStore } from "@/stores/uiStore";
import { cn } from "@/utils/cn";

interface NavEntry {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}

interface NavSection {
  id: string;
  label: string;
  items: NavEntry[];
}

const SECTIONS: NavSection[] = [
  {
    id: "browse",
    label: "Browse",
    items: [
      { to: "/", label: "Home", icon: Home, end: true },
      { to: "/discover", label: "Discover", icon: Compass },
      { to: "/search", label: "Search", icon: Search },
    ],
  },
  {
    id: "library",
    label: "Your Library",
    items: [
      { to: "/library", label: "Library", icon: Library },
      { to: "/liked", label: "Liked Songs", icon: Heart },
      { to: "/albums", label: "Albums", icon: Disc3 },
      { to: "/artists", label: "Artists", icon: Users },
      { to: "/recent", label: "Recently Played", icon: Clock3 },
    ],
  },
  {
    id: "playlists",
    label: "Playlists",
    items: [{ to: "/playlists", label: "All Playlists", icon: ListMusic }],
  },
];

export function Sidebar() {
  const collapsedPreference = useUiStore((state) => state.sidebarCollapsed);
  const toggle = useUiStore((state) => state.toggleSidebar);
  // Below 1100px the labels cost more than they give; collapse automatically
  // and hide the toggle so the button never appears to do nothing.
  const narrow = useMediaQuery("(max-width: 1100px)");
  const collapsed = collapsedPreference || narrow;

  return (
    <aside
      className={cn(
        "relative z-20 flex shrink-0 flex-col border-r border-line glass-1 pb-[88px] transition-[width] duration-200 ease-[cubic-bezier(0.22,0.61,0.36,1)]",
        collapsed ? "w-[76px]" : "w-[248px]",
      )}
      aria-label="Primary navigation"
    >
      <div className={cn("flex h-14 items-center gap-2.5", collapsed ? "justify-center px-0" : "px-4")}>
        <span
          className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-gradient-to-br from-accent to-accent-2 shadow-[0_6px_18px_-6px_var(--accent)]"
          aria-hidden
        >
          <span className="font-display text-[17px] leading-none text-[oklch(16%_0.03_300)]">
            V
          </span>
        </span>
        {!collapsed && (
          <span className="truncate text-[15px] font-semibold tracking-[-0.01em]">Veyra</span>
        )}
      </div>

      <nav className="no-scrollbar flex-1 overflow-y-auto overflow-x-hidden px-2 py-2">
        {SECTIONS.map((section) => (
          <div key={section.id} className="mb-4">
            {!collapsed && (
              <p className="px-2.5 pb-1.5 text-[10.5px] font-medium uppercase tracking-[0.16em] text-ink-3/70">
                {section.label}
              </p>
            )}
            <ul className="space-y-0.5">
              {section.items.map((item) => (
                <li key={item.to}>
                  <NavItem {...item} collapsed={collapsed} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className="border-t border-line/60 px-2 py-2">
        <NavItem to="/settings" label="Settings" icon={Settings} collapsed={collapsed} />
        {!narrow && (
          <button
            type="button"
            onClick={toggle}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className={cn(
              "mt-0.5 flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-[12.5px] text-ink-3 transition-colors hover:bg-white/[0.04] hover:text-ink-2",
              collapsed && "justify-center px-0",
            )}
          >
            {collapsed ? (
              <PanelLeftOpen size={16} strokeWidth={1.75} aria-hidden />
            ) : (
              <>
                <PanelLeftClose size={16} strokeWidth={1.75} aria-hidden />
                <span>Collapse</span>
              </>
            )}
          </button>
        )}
      </div>
    </aside>
  );
}

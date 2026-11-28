import {
  Clock3,
  Compass,
  Disc3,
  Heart,
  Home,
  Library,
  ListEnd,
  ListMusic,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Users,
  type LucideIcon,
} from "lucide-react";
import { Link } from "react-router-dom";

import { NavItem } from "@/components/layout/NavItem";
import { Tooltip } from "@/components/common/Tooltip";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useLibraryStore } from "@/stores/libraryStore";
import { useUiStore } from "@/stores/uiStore";
import { cn } from "@/utils/cn";

interface NavEntry {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}

const BROWSE: NavEntry[] = [
  { to: "/", label: "Home", icon: Home, end: true },
  { to: "/discover", label: "Discover", icon: Compass },
  { to: "/search", label: "Search", icon: Search },
];

const LIBRARY: NavEntry[] = [
  { to: "/library", label: "Library", icon: Library },
  { to: "/liked", label: "Liked Songs", icon: Heart },
  { to: "/albums", label: "Albums", icon: Disc3 },
  { to: "/artists", label: "Artists", icon: Users },
  { to: "/recent", label: "Recently Played", icon: Clock3 },
  { to: "/queue", label: "Queue", icon: ListEnd },
];

export function Sidebar() {
  const collapsedPreference = useUiStore((state) => state.sidebarCollapsed);
  const toggle = useUiStore((state) => state.toggleSidebar);
  const userPlaylists = useLibraryStore((state) => state.userPlaylists);
  const narrow = useMediaQuery("(max-width: 1100px)");
  const collapsed = collapsedPreference || narrow;

  return (
    <aside
      aria-label="Primary navigation"
      className={cn(
        "relative z-20 flex shrink-0 flex-col border-r border-line/70 glass-1 pb-[92px]",
        "transition-[width] duration-200 ease-[cubic-bezier(0.22,0.61,0.36,1)]",
        collapsed ? "w-[68px]" : "w-[236px]",
      )}
    >
      <div className={cn("flex h-14 items-center gap-2.5", collapsed ? "justify-center" : "px-4")}>
        <span
          className="grid h-7 w-7 shrink-0 place-items-center rounded-[8px] bg-accent text-on-accent shadow-[0_6px_18px_-8px_var(--accent)]"
          aria-hidden
        >
          <span className="font-display text-[15px] leading-none">V</span>
        </span>
        {!collapsed && (
          <span className="truncate text-[14px] font-semibold tracking-[-0.01em] text-ink">
            Veyra
          </span>
        )}
      </div>

      <nav className="no-scrollbar flex-1 overflow-y-auto overflow-x-hidden px-2 pb-2">
        <ul className="space-y-0.5">
          {BROWSE.map((item) => (
            <li key={item.to}>
              <NavItem {...item} collapsed={collapsed} />
            </li>
          ))}
        </ul>

        <div className="mt-5">
          {!collapsed && <p className="t-micro mb-1.5 px-2.5 text-ink-3/80">Library</p>}
          <ul className="space-y-0.5">
            {LIBRARY.map((item) => (
              <li key={item.to}>
                <NavItem {...item} collapsed={collapsed} />
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-5">
          {!collapsed && <p className="t-micro mb-1.5 px-2.5 text-ink-3/80">Playlists</p>}
          <ul className="space-y-0.5">
            <li>
              <NavItem to="/playlists" label="All Playlists" icon={ListMusic} collapsed={collapsed} />
            </li>
            {!collapsed &&
              userPlaylists.slice(0, 4).map((playlist) => (
                <li key={playlist.id}>
                  <Link
                    to={`/playlist/${playlist.id}`}
                    className="flex h-7 items-center gap-2.5 rounded-md px-2.5 text-[12px] text-ink-3 transition-colors hover:bg-hover hover:text-ink-2"
                  >
                    <span className="h-1 w-1 shrink-0 rounded-full bg-ink-3/60" aria-hidden />
                    <span className="truncate">{playlist.name}</span>
                  </Link>
                </li>
              ))}
          </ul>
        </div>
      </nav>

      <div className="border-t border-line/60 px-2 py-2">
        <NavItem to="/settings" label="Settings" icon={Settings} collapsed={collapsed} />
        {!narrow && (
          <Tooltip label={collapsed ? "Expand sidebar" : "Collapse sidebar"} side="right">
            <button
              type="button"
              onClick={toggle}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              className={cn(
                "mt-0.5 flex h-8.5 w-full items-center gap-2.5 rounded-md px-2.5 text-[12px] text-ink-3 transition-colors hover:bg-hover hover:text-ink-2",
                collapsed && "justify-center px-0",
              )}
            >
              {collapsed ? (
                <PanelLeftOpen size={16} strokeWidth={1.7} aria-hidden />
              ) : (
                <>
                  <PanelLeftClose size={16} strokeWidth={1.7} aria-hidden />
                  <span>Collapse</span>
                </>
              )}
            </button>
          </Tooltip>
        )}
      </div>
    </aside>
  );
}

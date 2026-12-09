import {
  BarChart3,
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

import appIcon from "@/assets/brand/app-icon.svg";
import GlassSurface from "@/components/common/GlassSurface.jsx";
import { Tooltip } from "@/components/common/Tooltip";
import { NavItem } from "@/components/layout/NavItem";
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
  { to: "/stats", label: "Stats", icon: BarChart3 },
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
        "relative z-20 hidden shrink-0 flex-col overflow-hidden border-r border-line bg-transparent md:flex",
        "transition-[width] duration-300 ease-[cubic-bezier(0.22,0.61,0.36,1)]",
        collapsed ? "w-[72px]" : "w-[240px]",
      )}
    >
      <GlassSurface
        width="100%"
        height="100%"
        borderRadius={0}
        refraction={false}
        blur={16}
        backgroundOpacity={0.16}
        saturation={1.18}
        className="desktop-glass-surface"
      >
        <div className="flex h-full min-h-0 w-full flex-col">
      <div
        className={cn(
          "flex h-14 shrink-0 items-center gap-2.5",
          collapsed ? "justify-center px-2" : "px-4",
        )}
      >
        <img
          src={appIcon}
          alt=""
          aria-hidden
          draggable={false}
          className="h-8 w-8 shrink-0 rounded-[9px]"
        />
        {!collapsed && (
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] font-semibold tracking-[-0.01em] text-ink">
              Veyra
            </span>
            <span className="block truncate text-[11px] text-ink-3">Your library</span>
          </span>
        )}
      </div>

      <nav className="no-scrollbar flex-1 overflow-y-auto overflow-x-hidden px-2.5 pb-2">
        <ul className="space-y-0.5">
          {BROWSE.map((item) => (
            <li key={item.to}>
              <NavItem {...item} collapsed={collapsed} />
            </li>
          ))}
        </ul>

        <div className="mt-6">
          {!collapsed && <p className="t-section mb-2 px-3">Library</p>}
          <ul className="space-y-0.5">
            {LIBRARY.map((item) => (
              <li key={item.to}>
                <NavItem {...item} collapsed={collapsed} />
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-6">
          {!collapsed && <p className="t-section mb-2 px-3">Playlists</p>}
          <ul className="space-y-0.5">
            <li>
              <NavItem to="/playlists" label="All Playlists" icon={ListMusic} collapsed={collapsed} />
            </li>
            {!collapsed &&
              userPlaylists.map((playlist) => (
                <li key={playlist.id}>
                  <Link
                    to={`/playlist/${playlist.id}`}
                    className="group flex h-9 items-center gap-2.5 rounded-[7px] px-2.5 transition-colors hover:bg-hover"
                  >
                    <span
                      aria-hidden
                      className="grid h-5 w-5 shrink-0 place-items-center rounded-[5px] border border-line bg-raised text-[9px] font-medium text-ink-2"
                    >
                      {playlist.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink-2 transition-colors group-hover:text-ink">
                      {playlist.name}
                    </span>
                  </Link>
                </li>
              ))}
          </ul>
        </div>
      </nav>

      <div className="shrink-0 border-t border-line p-2.5">
        <NavItem to="/settings" label="Settings" icon={Settings} collapsed={collapsed} />
        {!narrow && (
          <Tooltip label={collapsed ? "Expand sidebar" : "Collapse sidebar"} side="right">
            <button
              type="button"
              onClick={toggle}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              className={cn(
                "mt-0.5 flex h-9 w-full items-center gap-2.5 rounded-[7px] px-3 text-[12px] text-ink-3 transition-colors hover:bg-hover hover:text-ink-2",
                collapsed && "justify-center px-0",
              )}
            >
              {collapsed ? (
                <PanelLeftOpen size={15} strokeWidth={1.7} aria-hidden />
              ) : (
                <>
                  <PanelLeftClose size={15} strokeWidth={1.7} aria-hidden />
                  <span>Collapse</span>
                </>
              )}
            </button>
          </Tooltip>
        )}
      </div>
        </div>
      </GlassSurface>
    </aside>
  );
}

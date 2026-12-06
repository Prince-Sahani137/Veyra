import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { lazy, useState } from "react";
import { HashRouter, Route, Routes } from "react-router-dom";

import { AppShell } from "@/components/layout/AppShell";

// Routes are split into their own chunks so the shell, player and sidebar paint
// without waiting for every page in the app to download and parse.
const HomePage = lazy(() => import("@/pages/home").then((m) => ({ default: m.HomePage })));
const DiscoverPage = lazy(() => import("@/pages/discover").then((m) => ({ default: m.DiscoverPage })));
const SearchPage = lazy(() => import("@/pages/search").then((m) => ({ default: m.SearchPage })));
const LibraryPage = lazy(() => import("@/pages/library").then((m) => ({ default: m.LibraryPage })));
const LikedPage = lazy(() => import("@/pages/liked").then((m) => ({ default: m.LikedPage })));
const PlaylistsPage = lazy(() => import("@/pages/playlists").then((m) => ({ default: m.PlaylistsPage })));
const AlbumsPage = lazy(() => import("@/pages/albums").then((m) => ({ default: m.AlbumsPage })));
const StatsPage = lazy(() => import("@/pages/stats").then((m) => ({ default: m.StatsPage })));
const ArtistsPage = lazy(() => import("@/pages/artists").then((m) => ({ default: m.ArtistsPage })));
const RecentPage = lazy(() => import("@/pages/recent").then((m) => ({ default: m.RecentPage })));
const QueuePage = lazy(() => import("@/pages/queue").then((m) => ({ default: m.QueuePage })));
const SettingsPage = lazy(() => import("@/pages/settings").then((m) => ({ default: m.SettingsPage })));
const ImportPage = lazy(() => import("@/pages/import").then((m) => ({ default: m.ImportPage })));
const AlbumPage = lazy(() => import("@/pages/album").then((m) => ({ default: m.AlbumPage })));
const ArtistPage = lazy(() => import("@/pages/artist").then((m) => ({ default: m.ArtistPage })));
const OnlineArtistPage = lazy(() => import("@/pages/online-artist").then((m) => ({ default: m.OnlineArtistPage })));
const PlaylistPage = lazy(() => import("@/pages/playlist").then((m) => ({ default: m.PlaylistPage })));
const NotFoundPage = lazy(() => import("@/pages/not-found").then((m) => ({ default: m.NotFoundPage })));

export function App() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: 1,
            staleTime: 30_000,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <HashRouter>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<HomePage />} />
            <Route path="discover" element={<DiscoverPage />} />
            <Route path="search" element={<SearchPage />} />
            <Route path="library" element={<LibraryPage />} />
            <Route path="liked" element={<LikedPage />} />
            <Route path="playlists" element={<PlaylistsPage />} />
            <Route path="albums" element={<AlbumsPage />} />
            <Route path="artists" element={<ArtistsPage />} />
            <Route path="stats" element={<StatsPage />} />
            <Route path="recent" element={<RecentPage />} />
            <Route path="queue" element={<QueuePage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="import" element={<ImportPage />} />
            <Route path="album/:albumId" element={<AlbumPage />} />
            <Route path="artist/:artistId" element={<ArtistPage />} />
            <Route path="online-artist/:name" element={<OnlineArtistPage />} />
            <Route path="playlist/:playlistId" element={<PlaylistPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </HashRouter>
    </QueryClientProvider>
  );
}

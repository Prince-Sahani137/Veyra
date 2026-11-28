import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { HashRouter, Route, Routes } from "react-router-dom";

import { AppShell } from "@/components/layout/AppShell";
import { AlbumPage } from "@/pages/album";
import { AlbumsPage } from "@/pages/albums";
import { ArtistPage } from "@/pages/artist";
import { ArtistsPage } from "@/pages/artists";
import { DiscoverPage } from "@/pages/discover";
import { HomePage } from "@/pages/home";
import { LibraryPage } from "@/pages/library";
import { LikedPage } from "@/pages/liked";
import { NotFoundPage } from "@/pages/not-found";
import { PlaylistPage } from "@/pages/playlist";
import { PlaylistsPage } from "@/pages/playlists";
import { QueuePage } from "@/pages/queue";
import { RecentPage } from "@/pages/recent";
import { SearchPage } from "@/pages/search";
import { SettingsPage } from "@/pages/settings";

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
            <Route path="recent" element={<RecentPage />} />
            <Route path="queue" element={<QueuePage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="album/:albumId" element={<AlbumPage />} />
            <Route path="artist/:artistId" element={<ArtistPage />} />
            <Route path="playlist/:playlistId" element={<PlaylistPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </HashRouter>
    </QueryClientProvider>
  );
}

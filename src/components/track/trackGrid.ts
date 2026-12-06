/** One column template shared by list headers and rows so they always line up. */
export function trackGrid(showAlbum: boolean): string {
  return showAlbum
    ? "grid-cols-[28px_minmax(0,3fr)_32px_32px] sm:grid-cols-[28px_minmax(0,3fr)_minmax(0,2fr)_48px_32px_32px] lg:grid-cols-[28px_minmax(0,3fr)_minmax(0,2fr)_minmax(0,2fr)_48px_32px_32px]"
    : "grid-cols-[28px_minmax(0,3fr)_32px_32px] sm:grid-cols-[28px_minmax(0,3fr)_minmax(0,2fr)_48px_32px_32px]";
}

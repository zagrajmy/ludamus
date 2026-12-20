/**
 * Django's `event/decorative_background_blobs.html`: soft coral and teal shapes behind the event,
 * enroll and maps pages. They fill the scroller (`#app-scroll`, the nearest positioned box).
 */
export function DecorativeBlobs() {
  return (
    <div
      className="absolute inset-0 overflow-hidden pointer-events-none -z-50 print:hidden"
      aria-hidden="true"
    >
      <div className="absolute -top-24 -right-24 w-96 h-96 blob opacity-100 bg-linear-to-br from-coral-500/25 to-transparent" />
      <div className="absolute top-[400px] -left-64 w-80 h-80 blob-2 opacity-100 bg-linear-to-br from-teal-500/20 to-transparent" />
      <div className="absolute bottom-[800px] right-1/4 w-72 h-72 blob opacity-100 bg-linear-to-br from-coral-500/15 to-transparent" />
      <div className="absolute top-[1200px] -left-16 -rotate-45 w-64 h-64 blob-3 opacity-100 bg-linear-to-br from-teal-500/15 to-transparent" />
    </div>
  );
}

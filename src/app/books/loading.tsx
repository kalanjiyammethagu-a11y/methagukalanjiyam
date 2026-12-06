export default function BooksLoading() {
  return (
    <div className="min-h-screen px-4 sm:px-6 lg:px-8 py-10 max-w-7xl mx-auto space-y-8 animate-pulse">
      <div className="h-10 w-64 rounded-xl bg-black/5 dark:bg-white/5" />
      <div className="flex gap-2 overflow-hidden">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="h-9 w-28 rounded-full bg-black/5 dark:bg-white/5 shrink-0" />
        ))}
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-5">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="space-y-3 rounded-2xl p-3 bg-black/5 dark:bg-white/5">
            <div className="aspect-[3/4] w-full rounded-xl bg-black/10 dark:bg-white/10" />
            <div className="h-4 w-4/5 rounded bg-black/10 dark:bg-white/10" />
            <div className="h-3 w-2/5 rounded bg-black/10 dark:bg-white/10" />
          </div>
        ))}
      </div>
    </div>
  );
}

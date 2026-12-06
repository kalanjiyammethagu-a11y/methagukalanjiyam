export default function BlogLoading() {
  return (
    <div className="min-h-screen px-4 sm:px-6 lg:px-8 py-10 max-w-7xl mx-auto space-y-8 animate-pulse">
      <div className="h-10 w-72 rounded-xl bg-black/5 dark:bg-white/5" />
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="space-y-3 rounded-2xl p-4 bg-black/5 dark:bg-white/5">
            <div className="aspect-[16/10] w-full rounded-xl bg-black/10 dark:bg-white/10" />
            <div className="h-4 w-5/6 rounded bg-black/10 dark:bg-white/10" />
            <div className="h-3 w-full rounded bg-black/10 dark:bg-white/10" />
          </div>
        ))}
      </div>
    </div>
  );
}

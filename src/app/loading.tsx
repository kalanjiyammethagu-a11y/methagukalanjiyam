export default function HomeLoading() {
  return (
    <div className="min-h-screen bg-transparent px-4 sm:px-6 lg:px-8 py-8 max-w-7xl mx-auto space-y-10 animate-pulse">
      <div className="h-[340px] sm:h-[440px] w-full rounded-3xl bg-black/5 dark:bg-white/5" />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="space-y-3 rounded-2xl p-4 bg-black/5 dark:bg-white/5">
            <div className="aspect-[3/4] w-full rounded-xl bg-black/10 dark:bg-white/10" />
            <div className="h-4 w-3/4 rounded bg-black/10 dark:bg-white/10" />
            <div className="h-3 w-1/2 rounded bg-black/10 dark:bg-white/10" />
          </div>
        ))}
      </div>
    </div>
  );
}

import * as React from "react";

export function AdminTableSkeletonRows({
  rows = 6,
  cols = 6,
}: {
  rows?: number;
  cols?: number;
}) {
  return (
    <>
      {Array.from({ length: rows }).map((_, r) => (
        <tr key={r} className="animate-pulse">
          {Array.from({ length: cols }).map((__, c) => (
            <td key={c} className="py-3.5 px-4">
              <div
                className={`h-4 rounded bg-gray-200 ${
                  c === 0 ? "w-28" : c === cols - 1 ? "w-16 ml-auto" : "w-full max-w-[140px]"
                }`}
              />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

export function AdminCardsSkeleton({ cards = 3 }: { cards?: number }) {
  return (
    <div className="space-y-4 animate-pulse">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {Array.from({ length: cards }).map((_, i) => (
          <div key={i} className="bg-white rounded-2xl p-5 border border-gray-200 space-y-3">
            <div className="h-3 w-28 rounded bg-gray-200" />
            <div className="h-7 w-24 rounded bg-gray-200" />
            <div className="h-3 w-36 rounded bg-gray-100" />
          </div>
        ))}
      </div>
      <div className="bg-white rounded-2xl p-6 border border-gray-200 space-y-3">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="h-4 w-full rounded bg-gray-100" />
        ))}
      </div>
    </div>
  );
}

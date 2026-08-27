import { cn } from '@/lib/utils'

/**
 * The skeleton while a chart is assembled.
 *
 * Shaped like the real page — an identity line, a wide column, a narrow one — because a
 * layout that jumps when the data lands makes a doctor lose their place, and this page is
 * read in the seconds before a patient sits down.
 *
 * Nothing here is announced except one `role="status"` line. Eleven pulsing rectangles
 * described individually to a screen reader is noise; "loading the chart" is the fact.
 */
const Block = ({ className }: { className: string }) => (
  <div aria-hidden className={cn('animate-pulse rounded-lg bg-muted', className)} />
)

export default function ChartLoading() {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-6 py-6">
      <p role="status" className="sr-only">
        Loading the chart
      </p>

      <Block className="h-7 w-72" />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <Block className="h-72" />
          <Block className="h-56" />
          <Block className="h-56" />
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <Block className="h-48" />
          <Block className="h-40" />
        </div>
      </div>
    </div>
  )
}

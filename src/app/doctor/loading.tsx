/**
 * The skeleton the queue shows while the first database read is in flight.
 *
 * Four grey rows rather than a spinner, because the layout that follows is a list of rows
 * and a skeleton that matches it does not reflow the page when the data lands. The count is
 * arbitrary — nobody knows how many people are waiting yet, and pretending to would be
 * worse than obviously being a placeholder.
 *
 * `aria-hidden` on the rows with a single live message above them: a screen reader
 * announcing four empty list items is noise, and "Loading the queue" is the whole content.
 */
export default function DoctorQueueLoading() {
  return (
    <div className="mx-auto w-full max-w-7xl px-6 py-6">
      <p role="status" className="sr-only">
        Loading the queue
      </p>
      <div aria-hidden className="flex flex-col gap-2">
        {[0, 1, 2, 3].map((row) => (
          <div
            key={row}
            className="h-[58px] animate-pulse rounded-lg border border-border bg-card"
          />
        ))}
      </div>
    </div>
  )
}

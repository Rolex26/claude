import Link from 'next/link'

/**
 * A chart id that does not resolve.
 *
 * Separate from `error.tsx` and separate from the erasure page, because the three are
 * different facts and only one of them is actionable in the same way. This one means the
 * URL is wrong — a mistyped id, a link from a system that has its own ids — so the useful
 * thing is the queue, not a retry button.
 *
 * It deliberately does not say "no such patient". We know the id does not resolve; we do
 * not know whether the patient exists.
 */
export default function ChartNotFound() {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-6 py-16">
      <h1 className="text-xl font-semibold">No chart at this address</h1>
      <p className="text-sm text-muted-foreground">
        Nothing is stored under that id. Check the link, or find the patient in the queue by
        the code on their slip.
      </p>
      <Link href="/doctor" className="text-sm font-medium underline underline-offset-2">
        Back to the queue
      </Link>
    </div>
  )
}

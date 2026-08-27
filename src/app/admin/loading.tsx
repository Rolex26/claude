import { cn } from '@/lib/utils'

/**
 * The skeleton while the admin page loads.
 *
 * This one is genuinely worth having rather than a formality: the page probes every adapter
 * before it renders (see the comment in `page.tsx`), so an unreachable Ollama makes the wait
 * seconds long. Without this the admin sees nothing at all and reloads, starting the probes
 * again.
 */
const Block = ({ className }: { className: string }) => (
  <div aria-hidden className={cn('animate-pulse rounded-lg bg-muted', className)} />
)

export default function AdminLoading() {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 py-6">
      <p role="status" className="sr-only">
        Loading accounts and checking every adapter
      </p>
      <Block className="h-80" />
      <Block className="h-64" />
      <Block className="h-72" />
    </div>
  )
}

'use client'

import { StaffError } from '@/components/staff/staff-error'

export default function AdminError({
  error,
  reset,
}: {
  readonly error: Error & { readonly digest?: string }
  readonly reset: () => void
}) {
  return <StaffError error={error} reset={reset} what="the admin console" />
}

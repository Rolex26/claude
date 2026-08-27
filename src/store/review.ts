'use client'

/**
 * The read-back list, fetched once.
 *
 * A hook rather than fields on the kiosk store, for the same reason `useDocuments` is one:
 * this is read by exactly one screen and it is not part of the state that has to survive
 * navigation. Putting it in the store would keep the patient's whole answered history in
 * memory for the rest of the visit when the screen that needs it has already been left.
 *
 * `loaded` is separate from "lines is empty" because those are different situations. An
 * empty list means the interview had no visible questions, which cannot happen; a failed
 * request means the screen must not claim the patient answered nothing.
 */

import { useCallback, useState } from 'react'

import type { ReviewLine } from '@/features/interview/review'

import { api, isAborted } from './client'

type ReviewResponse = { readonly lines: readonly ReviewLine[] }

export type Review = {
  readonly lines: readonly ReviewLine[]
  readonly loaded: boolean
  readonly failed: boolean
  readonly load: () => Promise<void>
}

export const useReview = (): Review => {
  const [lines, setLines] = useState<readonly ReviewLine[]>([])
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)

  const load = useCallback(async (): Promise<void> => {
    try {
      const response = await api<ReviewResponse>('/api/interview/review')
      setLines(response.lines)
      setLoaded(true)
      setFailed(false)
    } catch (error: unknown) {
      if (!isAborted(error)) setFailed(true)
    }
  }, [])

  return { lines, loaded, failed, load }
}

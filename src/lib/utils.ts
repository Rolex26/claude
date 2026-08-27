import { clsx, type ClassValue } from "clsx"

import { twMerge } from "@/lib/design/class-merge"

/**
 * The shadcn `cn`, with one change: `twMerge` comes from `lib/design/class-merge`
 * rather than straight from `tailwind-merge`. An unconfigured merge does not know
 * `text-kiosk-option` is a font size and deletes the colour beside it — read that
 * file before changing this import back.
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

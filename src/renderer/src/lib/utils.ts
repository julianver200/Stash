import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

// DESIGN.md Typography: the six sizes are theme utilities (app.css @theme). tailwind-merge must know they are
// font sizes, or it reads text-section as a colour and drops it when a text colour follows in the same list.
const twMerge = extendTailwindMerge({
  extend: {
    theme: { text: ['section', 'meta', 'control', 'data', 'pane', 'title'] },
  },
})

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}

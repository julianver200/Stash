// CSP-safe drop-in for the `react-style-singleton` package (aliased in electron.vite.config.ts).
// Radix's scroll lock (react-remove-scroll, react-remove-scroll-bar) adds its rules through that package,
// which writes CSS text into a new <style> element; the renderer CSP (`style-src 'self'`, src/main/csp.ts)
// blocks that element, so the lock silently did nothing and every menu or dialog logged a violation.
// This version applies the same rules through a constructable stylesheet adopted by the document,
// which the CSP allows. Same exports and reference-counting behaviour as react-style-singleton 2.2.x.
import { useEffect } from 'react'

export const stylesheetSingleton = () => {
  let counter = 0
  let sheet: CSSStyleSheet | null = null
  return {
    add(style: string) {
      if (counter === 0 && typeof document !== 'undefined') {
        sheet = new CSSStyleSheet()
        sheet.replaceSync(style)
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
      }
      counter++
    },
    remove() {
      counter--
      if (!counter && sheet) {
        const s = sheet
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter((x) => x !== s)
        sheet = null
      }
    },
  }
}

export const styleHookSingleton = () => {
  const sheet = stylesheetSingleton()
  return (styles: string, isDynamic?: boolean) => {
    useEffect(() => {
      sheet.add(styles)
      return () => sheet.remove()
      // Matches the original: re-applies only when dynamic styles change.
    }, [styles && isDynamic])
  }
}

export const styleSingleton = () => {
  const useStyle = styleHookSingleton()
  const Sheet = ({ styles, dynamic }: { styles: string; dynamic?: boolean }) => {
    useStyle(styles, dynamic)
    return null
  }
  return Sheet
}

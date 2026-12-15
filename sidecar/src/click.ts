/**
 * Pressing something on the page before it is captured: "I am over 18", "Enter site",
 * "English", or whatever else stands between the visitor and the page. What to press is
 * given by the words on it, or as a CSS selector.
 */

/** How long the page is given to settle after each press. */
export const CLICK_SETTLE_MS = 1500;

/** The wanted words or selectors with blanks dropped. */
export function resolveClicks(wanted: string[] | undefined): string[] {
  return (wanted ?? []).map((w) => w.trim()).filter(Boolean)
}

/**
 * Runs in the page: presses the one thing `wanted` names and says what it pressed, or null
 * when nothing fits. A selector is tried first when `wanted` reads as one. Otherwise it is
 * the visible button or link whose words are exactly these, then one whose words start with
 * them, then the shortest that holds them. Case and spacing are not told apart.
 *
 * Serialised to the browser, so it stands alone: no named helpers inside it.
 */
export function clickInPage(wanted: string): string | null {
  const want = wanted.replace(/\s+/g, ' ').trim().toLowerCase()
  if (!want) return null
  let target: HTMLElement | null = null

  if (/^[#.[]|[>~+]|^[a-z][a-z0-9-]*[#.[]/i.test(wanted.trim())) {
    try {
      target = document.querySelector<HTMLElement>(wanted.trim())
    } catch {
      target = null
    }
  }

  if (!target) {
    const pressable = 'button, a, [role="button"], [role="link"], [role="menuitem"], [role="option"], [role="tab"], input[type="button"], input[type="submit"], summary, label'
    // The page, and what it keeps in open shadow roots: consent tools often live there.
    const roots: (Document | ShadowRoot)[] = [document]
    for (const el of Array.from(document.querySelectorAll('*')).slice(0, 8000)) {
      if (el.shadowRoot && roots.length < 200) roots.push(el.shadowRoot)
    }
    let best: HTMLElement | null = null
    let bestRank = 9
    let bestLength = Infinity
    for (const root of roots) {
      for (const el of Array.from(root.querySelectorAll<HTMLElement>(pressable))) {
        const box = el.getBoundingClientRect()
        if (box.width < 2 || box.height < 2) continue
        const style = getComputedStyle(el)
        if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) continue
        const words = ((el as HTMLInputElement).value && el.tagName === 'INPUT' ? (el as HTMLInputElement).value : el.innerText || el.getAttribute('aria-label') || '')
          .replace(/\s+/g, ' ')
          .trim()
          .toLowerCase()
        if (!words || words.length > 200) continue
        const rank = words === want ? 0 : words.startsWith(want) ? 1 : words.includes(want) ? 2 : 9
        if (rank < bestRank || (rank === bestRank && rank < 9 && words.length < bestLength)) {
          best = el
          bestRank = rank
          bestLength = words.length
        }
      }
    }
    target = bestRank < 9 ? best : null
  }

  if (!target) return null
  const said = (target.innerText || target.getAttribute('aria-label') || target.tagName).replace(/\s+/g, ' ').trim().slice(0, 80)
  target.click()
  return said
}

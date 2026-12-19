/**
 * Tab bar size that respects the Android system navigation bar. The screen recording (2026-12-03) showed the tab
 * icons drawn underneath the 3-button navigation bar because the height was a fixed 72 px with 10 px bottom padding.
 */
export const TAB_BAR_CONTENT = 62;

export function tabBarMetrics(bottomInset: number) {
  const inset = Math.max(0, Math.round(Number.isFinite(bottomInset) ? bottomInset : 0));
  const paddingBottom = Math.max(8, inset + 6);
  return { height: TAB_BAR_CONTENT + paddingBottom, paddingTop: 8, paddingBottom };
}

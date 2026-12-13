/** Where Item Edit's circular reveal starts and ends (EditOrigin in ItemEditScreen.kt). */
export const editOrigin = {
  /** The tapped row's circle, where the icon flies in from. */
  rect: null as DOMRect | null,
  take(): DOMRect | null {
    const r = this.rect
    this.rect = null
    return r
  },
  /** Where each on-screen row's circle is right now, by item id, so closing can fly to where the row is now. */
  live: new Map<string, DOMRect>(),
}

export function packForumCards(heights: readonly number[], columns: number, gap: number) {
  const bottoms = Array<number>(columns).fill(0)
  const positions = heights.map((height) => {
    let column = 0
    for (let i = 1; i < columns; i++) {
      if (bottoms[i] < bottoms[column]) column = i
    }
    const top = bottoms[column]
    bottoms[column] = top + height + gap
    return { column, top }
  })
  return { positions, height: Math.max(0, ...bottoms) - (heights.length ? gap : 0) }
}

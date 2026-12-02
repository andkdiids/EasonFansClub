/**
 * App beta.38 每日处方封套的固定画布规格。
 * 与 E:/ECFC/src/lib/prescription-design.ts 保持同源，Web 只做视觉等效渲染。
 */
export const PRESCRIPTION_DESIGN_CANVAS = Object.freeze({
  width: 1080,
  height: 1536,
  aspectRatio: 1080 / 1536,
  background: {
    bandY: 326,
    bandHeight: 205,
    stripeX: 884,
    stripeY: 78,
    stripeWidth: 130,
    stripeHeight: 1380,
  },
  paper: {
    x: 78,
    y: 100,
    width: 860,
    height: 1270,
  },
  header: {
    brandX: 160,
    brandY: 244,
    brandFontSize: 27,
    avatarX: 742,
    avatarY: 230,
    avatarRadius: 46,
    uidX: 800,
    uidY: 241,
    uidWidth: 126,
    uidFontSize: 22,
  },
  identity: {
    x: 550,
    nicknameY: 80,
    uidY: 116,
    width: 240,
    avatarY: 107,
    avatarRadius: 28,
    avatarGap: 14,
    nicknameFontSizes: [25, 23, 21, 19, 17, 15, 13],
    uidFontSizes: [20, 18, 16, 14, 12],
  },
  title: {
    x: 150,
    y: 475,
    width: 690,
    height: 180,
    maxLines: 1,
    fontSizes: [98, 90, 82, 74, 66, 58, 50, 42, 36, 30, 24],
  },
  quote: {
    x: 154,
    y: 690,
    width: 720,
    height: 290,
    maxLines: 4,
    fontSizes: [44, 42, 40, 38, 36, 34, 32, 30, 28, 26, 24],
  },
  rewardRule: {
    x: 455,
    y: 1080,
    width: 110,
    height: 7,
  },
  reward: {
    x: 180,
    y: 1120,
    width: 680,
    height: 70,
    maxLines: 1,
    fontSizes: [30, 28, 26, 24, 22, 20, 18],
  },
  date: {
    x: 610,
    y: 1244,
    width: 230,
    fontSize: 24,
  },
  stars: [
    { x: 240, y: 330, radius: 31 },
    { x: 238, y: 1345, radius: 30 },
  ],
  vinyl: {
    radius: 500,
  },
  typography: Object.freeze({
    brand: 27,
    uid: 22,
    title: 98,
    quote: 44,
    reward: 30,
    date: 24,
  }),
})

export function prescriptionIdentityLayout(nicknameWidth: number, uidWidth: number) {
  const identity = PRESCRIPTION_DESIGN_CANVAS.identity
  const textMaxWidth = Math.max(1, identity.width - identity.avatarRadius * 2 - identity.avatarGap)
  const fittedNicknameWidth = Math.min(textMaxWidth, Math.max(0, nicknameWidth))
  const fittedUidWidth = Math.min(textMaxWidth, Math.max(0, uidWidth))
  const textWidth = Math.max(fittedNicknameWidth, fittedUidWidth)
  const textRight = identity.x + identity.width
  const textLeft = textRight - textWidth

  return {
    textMaxWidth,
    textWidth,
    textLeft,
    nicknameX: textRight - fittedNicknameWidth,
    uidX: textRight - fittedUidWidth,
    avatarX: textLeft - identity.avatarGap - identity.avatarRadius,
    avatarY: identity.avatarY,
  }
}

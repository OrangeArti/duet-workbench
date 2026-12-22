import type { ClientModule } from 'claude-code'

type Hint = { text: string; link?: { label: string; href: string } }

const DELAY_MS = 500

// Kept here, not in the surface's state: setting state while drawing counts as a render loop, and the app
// then unmounts the card and shows this file's name in its place (seen live 2026-12-22).
const waits = new WeakMap<object, { stop?: () => void; isOver: boolean }>()

// The body of a hover card. A hover shows its Box at once, so the wait is here: hidden, the region has no
// width; laid out, it starts the clock and draws nothing until the pointer has rested that long.
const HintCard: ClientModule<Hint, number> = ({ text, link }, surface) => {
  const { Box, Text, Link } = surface.elements
  const wait = waits.get(surface) ?? { isOver: false }
  waits.set(surface, wait)
  if (surface.columns === 0) {
    wait.stop?.()
    wait.stop = undefined
    wait.isOver = false
  } else if (!wait.isOver && !wait.stop) {
    wait.stop = surface.every(DELAY_MS, () => {
      wait.stop?.()
      wait.stop = undefined
      wait.isOver = true
      surface.setState((surface.state ?? 0) + 1)
    })
  }

  return wait.isOver ? (
    <Box flexDirection="column" borderStyle="round" borderColor="promptBorder" backgroundColor="inverseText" padding="sm">
      <Text size="caption">{text}</Text>
      {link && <Text size="caption"><Link href={link.href}>{link.label}</Link></Text>}
    </Box>
  ) : <Box />
}

export default HintCard

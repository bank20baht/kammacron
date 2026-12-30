/** Small application artwork only; explicit statuses and functional icons belong to the UI. */
export const ILLUSTRATIONS = {
  cloud: '/illustrations/objects/cloud.webp?v=workshop-2',
  gear: '/illustrations/objects/gear.webp?v=workshop-2',
  mug: '/illustrations/objects/mug.webp?v=workshop-2',
  mirror: '/illustrations/objects/mirror.webp?v=workshop-2',
  clock: '/illustrations/objects/clock.webp?v=workshop-2',
  rice: '/illustrations/objects/rice.webp?v=workshop-2',
  banknote: '/illustrations/objects/banknote.webp?v=workshop-2',
} as const

export type Illustration = keyof typeof ILLUSTRATIONS

/** Global pause wins over active runs. */
export const workerIllustration = (worker: {
  paused: boolean
  running: readonly unknown[]
}): Illustration => (worker.paused ? 'mug' : worker.running.length > 0 ? 'gear' : 'cloud')

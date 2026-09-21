import type { NextConfig } from 'next'

const config: NextConfig = {
  // pg uses native Node APIs; keep it out of the bundle.
  serverExternalPackages: ['pg'],
}

export default config

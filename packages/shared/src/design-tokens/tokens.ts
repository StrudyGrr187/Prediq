/**
 * JS mirror of theme.css — for canvas, charts, motion-v configs.
 * Keep in sync with theme.css.
 */
export const colors = {
  bg: '#0b0e14',
  surface: '#11151f',
  surfaceRaised: '#161b28',
  glass: 'rgba(255, 255, 255, 0.04)',
  glassBorder: 'rgba(255, 255, 255, 0.08)',
  ink: '#e8ecf4',
  inkDim: '#9aa3b5',
  inkFaint: '#5c6474',
  accent: '#4c7dff',
  accentHover: '#6b93ff',
  win: '#34d39b',
  winSoft: 'rgba(52, 211, 155, 0.12)',
  winStrong: 'rgba(52, 211, 155, 0.16)',
  winBorder: 'rgba(52, 211, 155, 0.35)',
  loss: '#f4587a',
} as const

export const motion = {
  /** UI feedback range per design rules: 150–250ms */
  durationFast: 150,
  durationBase: 200,
  durationSlow: 250,
  easeSpring: [0.32, 0.72, 0.24, 1],
  /** Spring config for motion-v (leaderboard FLIP etc.) */
  spring: { stiffness: 320, damping: 32, mass: 1 },
} as const

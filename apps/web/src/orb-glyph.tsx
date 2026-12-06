

export function OrbGlyph({ large = false, animated = false }: { large?: boolean; animated?: boolean }) {
  const angles = [-60, 0, 60]
  return <svg className={'nx-orb' + (large ? ' nx-orb-large' : '') + (animated ? ' is-animated' : '')}
    viewBox="0 0 40 40" aria-hidden="true" focusable="false">
    {angles.map((tilt, orbit) => {
      const rotation = tilt * Math.PI / 180
      return <g key={tilt} className="nx-orbit">
        {Array.from({ length: 22 }, (_, index) => {
          const angle = index / 22 * Math.PI * 2
          const x = Math.cos(angle) * 15
          const y = Math.sin(angle) * 4.8
          return <circle key={index} cx={20 + x * Math.cos(rotation) - y * Math.sin(rotation)}
            cy={20 + x * Math.sin(rotation) + y * Math.cos(rotation)} r={index % 4 === 0 ? 1.45 : 1.05} />
        })}
        {orbit === 1 && <circle cx="20" cy="20" r="2.2" />}
      </g>
    })}
  </svg>
}

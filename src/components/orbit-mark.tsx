export function OrbitMark({ className, spin = false }: { className?: string; spin?: boolean }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <defs>
        <radialGradient id="orbit-planet" cx="33%" cy="28%" r="90%">
          <stop offset="0" stopColor="#F6A26B" />
          <stop offset="0.55" stopColor="#E87536" />
          <stop offset="1" stopColor="#C75A1F" />
        </radialGradient>
      </defs>
      {spin && (
        <g className="orbit-spin-slow">
          <circle
            cx="32"
            cy="32"
            r="18.5"
            fill="none"
            stroke="#A9B9D3"
            strokeWidth="1.6"
            strokeDasharray="3 6"
            strokeLinecap="round"
            opacity="0.6"
          />
          <circle cx="32" cy="13.5" r="2.2" fill="#E87536" />
        </g>
      )}
      <circle cx="32" cy="32" r="12.5" fill="url(#orbit-planet)" />
      <ellipse
        cx="32"
        cy="32"
        rx="24"
        ry="8.5"
        fill="none"
        stroke="#233D63"
        strokeWidth="2.4"
        strokeLinecap="round"
        transform="rotate(-18 32 32)"
        opacity="0.92"
      />
      <circle
        cx="9.7"
        cy="36.4"
        r="3"
        fill="#F3C49D"
        stroke="#FFFFFF"
        strokeWidth="1.2"
      />
      <circle cx="54.8" cy="24.6" r="1.8" fill="#A9B9D3" />
    </svg>
  );
}

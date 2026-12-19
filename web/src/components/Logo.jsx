/** Cadence-Logo: Rhythmus-Balken (Takt/Pulsschlag), monochrom im shadcn-Stil. */
export default function Logo({ size = 32, animated = false }) {
  return (
    <svg className={`logo-mark ${animated ? "animated" : ""}`} width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#fafafa" />
      <g fill="#09090b">
        <rect className="b1" x="6.5" y="13" width="3.4" height="6" rx="1.7" />
        <rect className="b2" x="11.6" y="8.5" width="3.4" height="15" rx="1.7" />
        <rect className="b3" x="16.8" y="11" width="3.4" height="10" rx="1.7" />
        <rect className="b4" x="22" y="14" width="3.4" height="4" rx="1.7" fill="#f97316" />
      </g>
    </svg>
  );
}

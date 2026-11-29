import Link from "next/link";
export function Blossom() {
  return (
    <svg className="blossom" viewBox="-25 -25 50 50" aria-hidden="true">
      <g fill="currentColor">
        {[0, 72, 144, 216, 288].map((angle) => (
          <path
            key={angle}
            transform={`rotate(${angle})`}
            d="M0,-2 C-7,-6 -11,-13 -8,-20 L-3,-18 L0,-23 C7,-21 10,-12 5,-6 Z"
          />
        ))}
      </g>
      <circle cx="0" cy="0" r="2.2" fill="var(--paper)" />
    </svg>
  );
}
export function Wordmark() {
  return (
    <Link href="/" aria-label="kotoba home" className="wordmark">
      <Blossom />
      <span>kotoba</span>
      <span className="brand-ja" lang="ja">
        ことば
      </span>
    </Link>
  );
}

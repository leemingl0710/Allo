/** Allo 로고 (종이접기 A). src/app/icon.svg와 같은 그림 */
export function Logo({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={className} role="img" aria-label="Allo">
      <rect width="64" height="64" rx="14" fill="#EAF0F7" />
      <polygon points="32,10 18,52 32,42" fill="#3573C2" />
      <polygon points="32,10 46,52 32,42" fill="#173D72" />
      <polygon points="23,37 41,37 32,31" fill="#8FB6E2" />
      <polygon points="32,42 18,52 46,52" fill="#BDD4EE" />
    </svg>
  );
}

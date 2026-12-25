// the bits of "rz", one byte in each two rows. public/mark.svg is the same.
export function Mark({ size = 17 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 17 17" fill="currentColor" shapeRendering="crispEdges" aria-hidden="true">
      <path d="M5 1h3v3h-3zM9 1h3v3h-3zM13 1h3v3h-3zM9 5h3v3h-3zM5 9h3v3h-3zM9 9h3v3h-3zM13 9h3v3h-3zM1 13h3v3h-3zM9 13h3v3h-3z" />
    </svg>
  );
}

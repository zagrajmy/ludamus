export type IconPath = Readonly<{ clipRule?: "evenodd"; d: string; fillRule?: "evenodd" }>;

export type IconData = Readonly<{
  paths: readonly IconPath[];
  variant: "micro" | "mini" | "outline" | "solid";
}>;

const viewBoxes = {
  micro: "0 0 16 16",
  mini: "0 0 20 20",
  outline: "0 0 24 24",
  solid: "0 0 24 24",
} as const;

const sizes = { micro: 16, mini: 20, outline: 24, solid: 24 } as const;

/** A Heroicon, drawn the way Django's `{% heroicon_* %}` tags draw it. */
export function Icon({ icon, className }: { icon: IconData; className?: string }) {
  const outline = icon.variant === "outline";
  return (
    <svg
      viewBox={viewBoxes[icon.variant]}
      width={sizes[icon.variant]}
      height={sizes[icon.variant]}
      fill={outline ? "none" : "currentColor"}
      strokeWidth={outline ? 1.5 : undefined}
      stroke={outline ? "currentColor" : undefined}
      aria-hidden="true"
      className={`shrink-0 ${className ?? ""}`}
    >
      {icon.paths.map((path) => (
        <path
          key={path.d}
          d={path.d}
          fillRule={path.fillRule}
          clipRule={path.clipRule}
          strokeLinecap={outline ? "round" : undefined}
          strokeLinejoin={outline ? "round" : undefined}
        />
      ))}
    </svg>
  );
}

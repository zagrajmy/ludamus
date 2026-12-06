export type IconPath = Readonly<{
  clipRule?: "evenodd";
  d: string;
  fillRule?: "evenodd";
}>;

export type IconData = Readonly<{
  paths: readonly IconPath[];
  variant: "micro" | "mini" | "outline" | "solid";
}>;

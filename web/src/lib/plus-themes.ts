export const themes = {
  cyberpunk: { name: "Cyberpunk", mode: "dark" },
  matrix: { name: "Matrix", mode: "dark" },
  sakura: { name: "Sakura", mode: "light" },
  space: { name: "Space", mode: "dark" },
  pixel: { name: "Pixel", mode: "light" },
  midnight: { name: "Midnight", mode: "dark" },
  ice: { name: "Ice", mode: "light" },
  cat: { name: "Cat", mode: "light" },
} as const;
export type Skin = keyof typeof themes;
export const skins = Object.keys(themes) as Skin[];

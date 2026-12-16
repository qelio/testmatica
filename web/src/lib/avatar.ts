const palette = [
  "bg-grape/15 text-grape",
  "bg-sky/15 text-sky",
  "bg-brand/15 text-brand-text",
  "bg-pink/15 text-pink",
  "bg-tutor/15 text-tutor",
];

// В чате имя стоит первым, в списках класса — фамилия. Отчество в чате опускается.
export function avatarTone(name: string): string {
  const key = name.trim().toLowerCase().split(/\s+/).slice(0, 2).sort().join(" ");
  let hash = 0;
  for (const char of key) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return palette[hash % palette.length];
}

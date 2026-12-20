export const PET_EVENT = "tm:pet-result";

// Вызывается только после явной проверки, доступной самому ученику.
export function petReaction(status?: string, code = false) {
  const mood =
    status === "correct"
      ? "happy"
      : code && (status === "incorrect" || status === "error")
        ? "oops"
        : null;
  if (mood) window.dispatchEvent(new CustomEvent(PET_EVENT, { detail: mood }));
}

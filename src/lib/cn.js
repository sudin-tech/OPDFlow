/** Join conditional class names without pulling in a utility dependency. */
export function cn(...values) {
  return values.flat(Infinity).filter(Boolean).join(' ');
}

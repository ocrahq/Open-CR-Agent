// What ocra counts a token as before a model has answered: the plan's
// estimate, the size of a bundle and a runtime's count of what it has not
// sent yet agree on it.
export const CHARS_PER_TOKEN = 4;

export function estimateTokens(text: string | number): number {
  return Math.ceil((typeof text === "number" ? text : text.length) / CHARS_PER_TOKEN);
}

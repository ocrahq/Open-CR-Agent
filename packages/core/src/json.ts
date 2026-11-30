// The value a JSON text holds, or undefined when the text is not JSON: no
// JSON text holds undefined, so it cannot be mistaken for a value.
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// The scripts run before a build, so they cannot take core's compareText;
// this is the same order: by code unit, the same on every machine.
/**
 * @param {string} a
 * @param {string} b
 */
export function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

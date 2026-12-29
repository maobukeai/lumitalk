/** One lazy boundary keeps the shared shader code and weights out of the boot bundle. */
export function loadMediaRenderer() {
  return import('./mediaSharpen.web');
}

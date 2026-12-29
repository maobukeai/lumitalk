// Native readers use their own Image surface. Avoid bundling WebGL weights on phones.
export async function loadMediaRenderer() {
  return null;
}

/** 将目录的下一批工作排到输入与渲染任务之后。没有任务调度器的原生端也让出 JS 线程。 */
export function yieldForInput(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: {
    postTask?: (task: () => void, options: { priority: 'background' }) => Promise<void>;
  } }).scheduler;
  return scheduler?.postTask?.(() => {}, { priority: 'background' }) ??
    new Promise<void>((resolve) => setTimeout(resolve, 0));
}

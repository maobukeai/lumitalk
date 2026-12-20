type ActiveOutput = 'receiver' | 'speaker';
type Output = ActiveOutput | 'system';
type Request = (speaker: boolean) => Promise<boolean>;
type State = { route: Output; busy: boolean };

const system: State = { route: 'system', busy: false };

/** Only a native route confirmation may turn the speaker indicator on or off. */
export class CallOutput {
  private state = system;
  private listeners = new Set<() => void>();
  private owner: { id: number; request: Request } | null = null;
  private pending: ((confirmed: boolean) => void) | null = null;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  read = (): State => this.state;

  private update(route: Output, busy = false) {
    if (this.state.route === route && this.state.busy === busy) return;
    this.state = { route, busy };
    this.listeners.forEach((fn) => fn());
  }

  attach(id: number, request: Request) {
    this.owner = { id, request };
    this.pending?.(true);
    this.update('system');
  }

  clear(id: number) {
    if (this.owner?.id !== id) return;
    this.owner = null;
    this.pending?.(true);
    this.update('system');
  }

  confirm(id: number, output?: string) {
    if (this.owner?.id !== id) return;
    const route = output === 'speaker' || output === 'receiver' ? output : 'system';
    if (this.state.route === route) return;
    this.pending?.(true);
    this.update(route);
  }

  async toggle(): Promise<boolean> {
    const owner = this.owner;
    const { route, busy } = this.state;
    if (!owner || busy || route === 'system') return false;
    const speaker = route === 'receiver';
    return new Promise<boolean>((resolve) => {
      const done = (confirmed: boolean) => {
        if (this.pending !== done) return;
        clearTimeout(timeout);
        this.pending = null;
        if (!confirmed) this.update(this.state.route);
        resolve(confirmed);
      };
      const timeout = setTimeout(() => done(false), 2200);
      this.pending = done;
      this.update(route, true);
      void owner.request(speaker).then((accepted) => {
        if (!accepted) done(false);
      }).catch(() => done(false));
    });
  }
}

export const callOutput = new CallOutput();

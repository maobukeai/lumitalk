/** Writes sharing a storage key are ordered. Failure is reported to the caller,
 * but cannot poison the next write or prevent a dataset change from draining. */
export class PreferenceWrites {
  private pending = new Map<string, Promise<void>>();

  run<T>(key: string, save: () => Promise<T>): Promise<T> {
    const previous = this.pending.get(key);
    const write = previous ? previous.then(save) : save();
    const finish = () => {
      if (this.pending.get(key) === settled) this.pending.delete(key);
    };
    const settled = write.then(finish, finish);
    this.pending.set(key, settled);
    return write;
  }

  values() { return this.pending.values(); }
  clear() { this.pending.clear(); }
}

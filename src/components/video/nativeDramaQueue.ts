import type { AndroidDramaPlaylists } from './androidDramaPlaylists';

/** 只有播放器交接才改变所有者。旧组件的卸载不能关掉已经接管的播放器。 */
export interface DramaTarget {
  url: string;
  type: 'hls' | 'progressive';
  title?: string;
  posterUrl?: string | null;
  /** 已挂载安卓短剧显示区域，且当前是可预载相邻集的本地文件。 */
  stagedFile?: boolean;
}

export function canReuseDramaPlayer(type: DramaTarget['type'], uri: string, stagedFile = false) {
  return type === 'hls' || /^https?:\/\//i.test(uri) || (stagedFile && uri.startsWith('file:///'));
}

// 连滑时，如果迟迟收不到前台进度或解码器输入，就停止扩展候播。
const PROGRESS_GRACE_MS = 3600;
const COLD_START_GRACE_MS = 1100;

interface PreviewPlayer {
  status: string;
  readonly videoTrack?: unknown;
  release(): void;
  addListener(event: 'statusChange', listener: (event: { status: string }) => void): { remove(): void };
}
type Preview<T> = {
  controller: AbortController;
  uri?: string;
  player?: T;
  carried?: boolean;
  overlapTimer?: ReturnType<typeof setTimeout>;
  listener?: { remove(): void };
};

export class NativeDramaQueue<T extends PreviewPlayer> {
  private owner?: object;
  private current = '';
  private activatedAt = 0;
  private rapidAdvance = false;
  private continueOnArrival = false;
  private continueUntil = 0;
  private targets: readonly DramaTarget[] = [];
  private readonly jobs = new Map<string, Preview<T>>();
  private readonly listeners = new Set<() => void>();
  private notifyPending = false;
  private active = false;
  private single = false;
  private readonly failed = new Set<string>();
  private pauseTimer?: ReturnType<typeof setTimeout>;
  private attached?: T;
  private retiring?: { owner: object; player: T };
  private spare?: { player: T; expiry?: ReturnType<typeof setTimeout> };
  private resumePreparation?: () => void;

  constructor(
    private readonly resolve: (url: string, signal: AbortSignal) => Promise<string>,
    private readonly create: (target: DramaTarget, uri: string, second: boolean, reusable?: T) => T,
    private readonly playlists?: AndroidDramaPlaylists,
    private readonly releasePlayer: (player: T) => void = player => player.release(),
  ) {}

  /** 登记当前画面，播放器本身仍由前台组件持有。 */
  attach(owner: object, player: T) {
    if (owner === this.owner) this.attached = player;
  }

  /** 保留纹理和清空旧媒体期间到达的首帧通知属于上一集。 */
  isRetiring(player: T) {
    return this.retiring?.player === player || this.spare?.player === player;
  }

  /** 列表预览和播放器各自只挂载自己的候播画面。 */
  previews(owner: object | null): T[] {
    if (owner === null ? Boolean(this.current) : owner !== this.owner) return [];
    const players: T[] = [];
    for (const { player } of this.jobs.values()) if (player) players.push(player);
    // 清空旧集到补位之间，保留同一个纹理。切断再绑定会阻塞下一次解码。
    const retained = this.retiring?.player ?? this.spare?.player;
    if (retained) players.push(retained);
    return players;
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private notifyViews() {
    // 接管发生于新播放器初始化期间，等这一批增删完成再通知视图。
    if (this.notifyPending || !this.listeners.size) return;
    this.notifyPending = true;
    queueMicrotask(() => {
      this.notifyPending = false;
      for (const listener of this.listeners) listener();
    });
  }

  take(owner: object, mediaUrl: string, next?: string | null, allowPlaylist = false): T | undefined {
    this.takeSpare(false);
    const previous = this.owner;
    const fromList = !this.current;
    const adjacent = this.targets[0];
    const expected = adjacent?.url;
    const prepared = allowPlaylist && adjacent?.type === 'hls' ? this.playlists?.preparing(adjacent.url) : undefined;
    const now = Date.now();
    const quick = now - this.activatedAt < 700;
    const consecutive = this.rapidAdvance && quick;
    this.rapidAdvance = Boolean(this.current && expected && now - this.activatedAt < 1800 &&
      (expected === mediaUrl || this.jobs.get(expected)?.uri === mediaUrl || prepared?.uri === mediaUrl));
    if (!this.rapidAdvance) this.continueUntil = 0;
    this.activatedAt = now;
    this.owner = owner;
    this.current = mediaUrl;
    this.active = false;
    this.targets = [];
    this.failed.clear();
    clearTimeout(this.pauseTimer);
    this.pauseTimer = undefined;
    let promoted: T | undefined;
    for (const [key, job] of this.jobs) {
      if (job.uri === mediaUrl && job.player && job.player.status !== 'error') {
        promoted = job.player;
        job.player = undefined;
      } else if (key === next) {
        job.carried = fromList || this.rapidAdvance;
        continue;
      }
      this.remove(key);
    }
    this.continueOnArrival = false;
    if (next && !this.single && previous && this.attached) {
      const recent = this.rapidAdvance && now < this.continueUntil;
      // 若首集还没出画就连续滑过两集，只给一次很短的窗口。过期后必须等到真实缓冲。
      const cold = this.rapidAdvance && !this.continueUntil && !promoted && !this.jobs.size;
      // 用户在第二个候播位启动前就滑到了下一集，此时也可只恢复紧邻的一位。
      const missedNext = quick && recent && promoted && !this.jobs.size;
      this.continueOnArrival = Boolean(missedNext || (consecutive && (recent || cold)));
      if (recent) {
        const { status } = this.attached;
        // Android 在解码器收到视频轨时更新 videoTrack，换源时清空。
        // 连滑期间只用它确认下载仍有进展，不能据此判定新集可播放。
        if (status === 'readyToPlay' || (consecutive && status === 'loading' && this.attached.videoTrack)) {
          this.continueUntil = now + PROGRESS_GRACE_MS;
        }
      }
      if (promoted) this.retiring = { owner: previous, player: this.attached };
    }
    this.attached = undefined;
    // 连滑可能比候播的启动更快。只取已经完成且与实际地址相符的清单，切集不等后台网络。
    if (!promoted && this.rapidAdvance && adjacent && prepared?.data && prepared.uri === mediaUrl) {
      try {
        return this.create(adjacent, mediaUrl, false);
      } catch {
        // 仍可由前台按原地址创建播放器。
      }
    }
    return promoted;
  }

  /** 用户已选中首卡。只在邻集清单已经准备好时，利用播放器展开的时间准备它的首片。 */
  selectNext(owner: object, next: DramaTarget) {
    const first = this.targets[0];
    if (this.owner !== owner || this.current || this.single || !this.active || this.jobs.size !== 1 ||
        first?.type !== 'hls' || !this.jobs.get(first.url)?.player || next.type !== 'hls' ||
        first.url === next.url || !this.playlists?.preparing(next.url)?.data) return;
    this.targets = [first, next];
    this.start(next);
  }

  hasOpening(owner: object) {
    const next = this.targets[0];
    return owner === this.owner && !this.single && !this.rapidAdvance && Boolean(this.attached) &&
      next?.type === 'hls' && Boolean(this.playlists?.preparing(next.url)?.data);
  }

  /** 只有相邻集接管成功才交回旧播放器。清空上集内容后最多留到下一次补位。 */
  retire(owner: object, player: T, reset?: (player: T) => Promise<void>) {
    const retained = this.retiring?.owner === owner && this.retiring.player === player;
    if (retained) this.retiring = undefined;
    // 快速略过的一集可能还在加载，仍要等原生层确认清空后才能复用。
    const status = retained && reset ? player.status : undefined;
    if (!reset || (status !== 'readyToPlay' && status !== 'loading')) {
      if (retained) {
        this.resumePreparation?.();
        this.notifyViews();
      }
      this.releasePlayer(player);
      return;
    }
    const slot: NonNullable<typeof this.spare> = { player };
    this.spare = slot;
    void Promise.resolve().then(() => reset(player)).then(() => {
      if (this.spare !== slot) {
        this.releasePlayer(player);
        return;
      }
      slot.expiry = setTimeout(() => this.takeSpare(false), 550);
      this.resumePreparation?.();
    }, () => {
      if (this.spare === slot) {
        this.spare = undefined;
        this.resumePreparation?.();
        this.notifyViews();
      }
      this.releasePlayer(player);
    });
  }

  private waitForReset() {
    // 45 ms 是上限。清空完成、失败或下一次滑动时都立即唤醒，过期任务会再次检查归属。
    this.resumePreparation?.();
    return new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        if (this.resumePreparation === finish) this.resumePreparation = undefined;
        resolve();
      };
      const timer = setTimeout(finish, 45);
      this.resumePreparation = finish;
    });
  }

  private takeSpare(reuse: boolean): T | undefined {
    this.resumePreparation?.();
    if (this.retiring || this.spare) this.notifyViews();
    this.retiring = undefined;
    const slot = this.spare;
    this.spare = undefined;
    // 清空中的播放器由 retire 在异步完成后释放，不能交给下一集。
    if (slot?.expiry === undefined) return;
    clearTimeout(slot.expiry);
    if (reuse) return slot.player;
    this.releasePlayer(slot.player);
  }

  update(owner: object, targets: readonly DramaTarget[], state: 'ready' | 'arriving' | 'hold' | 'stop') {
    if (this.owner !== owner) return;
    if (state === 'stop') {
      this.continueUntil = 0;
      this.takeSpare(false);
    }
    this.active = state === 'ready';
    if (this.active) this.continueUntil = Date.now() + PROGRESS_GRACE_MS;
    // 连续上滑才为直连 MP4 增开一个位置。本地文件和需要落盘的动态地址仍只准备相邻集。
    const [next, following] = targets;
    const allowPair = !this.single && next && following && next.type === following.type &&
      (next.type === 'hls' || (this.rapidAdvance && /^https?:\/\//i.test(next.url) && /^https?:\/\//i.test(following.url)));
    this.targets = state === 'stop' ? [] : targets.slice(0, allowPair ? 2 : 1);
    for (const key of this.jobs.keys()) {
      if (!this.targets.some((target) => target.url === key)) this.remove(key);
    }
    const adjacent = next && this.jobs.get(next.url);
    const arrivingWithNext = state === 'arriving' && next?.type === 'hls' && adjacent?.carried;
    const extend = arrivingWithNext && allowPair && (this.continueOnArrival ||
      (Date.now() < this.continueUntil && this.playlists?.preparing(following.url)));
    // 连续滑过两个仍在加载的候播时，队列会暂时为空。沿用最近的加载进度，只补紧邻一集。
    const recoverNext = state === 'arriving' && next?.type === 'hls' && !this.single &&
      !adjacent && this.continueOnArrival;
    // 首屏加载期间只提前读邻集清单。正常播放只在已有缓冲或连滑补位时扩展。
    const opening = state === 'arriving' && !this.rapidAdvance && this.attached && allowPair &&
      next?.type === 'hls' && targets.length > 2;
    const listed = opening && this.playlists?.preparing(next.url);
    if (state === 'stop' || this.single || next?.type !== 'hls') this.playlists?.update('', [], false);
    else {
      const urls = targets.map(target => target.url);
      // 正在相邻切集时可以继续读小清单。失去缓冲后不因此创建更多候播播放器。
      const sliding = state === 'arriving' && this.rapidAdvance && urls.length > 2;
      const preparingNext = opening && (listed || adjacent);
      const run = Boolean(this.active || extend || recoverNext || preparingNext || sliding);
      this.playlists?.update(this.current, urls, run, this.rapidAdvance ? 'sliding' : 'playing');
      if (opening && !preparingNext) this.playlists?.opening(this.current, urls, false);
      else if (recoverNext && allowPair && this.attached) this.playlists?.delayed();
    }
    this.continueOnArrival = false;
    if (state === 'hold' || state === 'arriving') {
      // 当前集和下一集都已开始加载。连滑时只补一个空位，避免为等待进度采样而中断预载。
      if (extend && adjacent.player) this.start(following);
      else if (recoverNext) {
        if (!this.continueUntil) this.continueUntil = Date.now() + COLD_START_GRACE_MS;
        this.start(next);
      }
      // 短暂换集或拖动保留在途的相邻集，持续卡顿时把带宽交还前台。
      // 即使不再开启新任务，也让在途的下一集等到本集第一批缓冲信息。
      if (!this.pauseTimer && this.jobs.size) {
        this.pauseTimer = setTimeout(() => {
          this.pauseTimer = undefined;
          this.playlists?.pause();
          for (const [key, job] of this.jobs) {
            if (job.player?.status !== 'readyToPlay') this.remove(key);
          }
        }, arrivingWithNext || recoverNext ? 650 : 350);
      }
      return;
    }
    clearTimeout(this.pauseTimer);
    this.pauseTimer = undefined;
    this.fill();
  }

  private fill() {
    const [next, following] = this.targets;
    if (!this.active || !next) return;
    const first = this.jobs.get(next.url);
    if (!first) {
      this.start(next);
      if (following?.type === 'hls' && this.playlists?.preparing(following.url) && this.attached) this.start(following);
    } else if (!this.single && following && first.player && (first.carried || first.player.status === 'readyToPlay')) {
      // 相邻集在前台缓冲达标之前就已开始准备，达标后可立即补上第二位。
      this.start(following);
    }
  }

  private start(target: DramaTarget) {
    const key = target.url;
    if (!key || key === this.current || this.jobs.has(key) || this.failed.has(key)) return;
    const job: Preview<T> = { controller: new AbortController(), carried: !this.active };
    this.jobs.set(key, job);
    const fail = () => {
      if (this.jobs.get(key) !== job) return;
      this.failed.add(key);
      this.remove(key);
      // 某些机型的解码器数量有限，额外候播位失败后本次播放不再尝试。
      if (this.targets[1]?.url === key) this.reduce();
    };
    void this.resolve(key, job.controller.signal).then(async (uri) => {
      // 连滑补位和第二候播位复用已有的清单请求。切到前台时 take 会取消对这份任务的等待。
      const pending = (this.rapidAdvance || this.targets[1]?.url === key) && this.playlists?.preparing(key)?.pending;
      if (pending) {
        await pending;
        if (this.jobs.get(key) !== job) return;
      }
      // React 先提交新集再卸载旧集。连滑和第二候播位可以等旧播放器清空，直接打开不等待。
      const reusable = canReuseDramaPlayer(target.type, uri, target.stagedFile);
      if (reusable && (this.rapidAdvance || this.targets[1]?.url === key) &&
          (this.retiring || (this.spare && this.spare.expiry === undefined))) {
        await this.waitForReset();
      }
      if (this.jobs.get(key) !== job) return;
      if (!uri || uri === this.current || [...this.jobs.values()].some((other) => other.uri === uri)) {
        this.remove(key);
        return;
      }
      job.uri = uri;
      const spare = this.takeSpare(reusable);
      const player = this.create(target, uri, this.targets[1]?.url === key, spare);
      job.player = player;
      this.notifyViews();
      const onStatus = ({ status }: { status: string }) => {
        if (this.jobs.get(key) !== job) return;
        if (status === 'error') fail();
        else if (status === 'readyToPlay') {
          clearTimeout(job.overlapTimer);
          this.fill();
        }
      };
      // 给下一集优先使用网络的时间。慢清单不应挡住后面一集，前台缓冲不足时仍暂停补位。
      const [next, following] = this.targets;
      if (this.active && this.attached && next?.url === key && following?.type === 'hls' && !this.single) {
        const owner = this.owner;
        job.overlapTimer = setTimeout(() => {
          if (this.owner !== owner || !this.active || this.single || this.jobs.get(key) !== job ||
              this.targets[0]?.url !== key || this.targets[1]?.url !== following.url) return;
          this.start(following);
          this.playlists?.delayed();
        }, 300);
      }
      job.listener = player.addListener('statusChange', onStatus);
      onStatus(player);
    }).catch(fail);
  }

  private remove(key: string) {
    const job = this.jobs.get(key);
    if (!job) return;
    this.jobs.delete(key);
    this.notifyViews();
    clearTimeout(job.overlapTimer);
    job.listener?.remove();
    job.controller.abort();
    if (job.player) this.releasePlayer(job.player);
  }

  reduce() {
    this.takeSpare(false);
    this.single = true;
    this.playlists?.reset();
    const extra = this.targets[1];
    if (extra && extra.url !== this.targets[0]?.url) this.remove(extra.url);
    this.targets = this.targets.slice(0, 1);
  }

  close(owner: object) {
    if (owner !== this.owner) return;
    this.update(owner, [], 'stop');
    this.playlists?.reset();
    this.owner = undefined;
    this.attached = undefined;
    this.current = '';
    this.rapidAdvance = false;
    this.single = false;
    this.failed.clear();
  }
}

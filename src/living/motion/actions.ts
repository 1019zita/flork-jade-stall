/**
 * 协程动作系统。
 *
 * 旧方案：动作 = 写死时间戳的时间轴（例如切石动作 23 个时间点），任何一步慢了或被打断，
 *         后面的帧全部错位；道具接触靠“在第 N 毫秒手应该刚好在这里”。
 * 新方案：动作 = 生成器脚本，等待的是“条件”而不是“时间”：
 *
 *   yield* reach(ctx, "R", flashlight.grip);   // 手真正到达才继续
 *   flashlight.attach("R");                     // 此刻手就在握点上，接触由几何保证
 *
 * 脚本可以随时被取消（`gen.return()` 会执行 finally），清理逻辑写在 finally 里：
 * 松手、道具回位、表情复原——被用户拎起时动作中断也不会留下“半截状态”。
 */

/** 等待条件：秒数；谓词（为真时继续）；null 表示下一帧。 */
export type Wait = number | (() => boolean) | null;

/** 动作脚本。`yield` 表达式的值是本帧 dt。 */
export type Script = Generator<Wait, void, number>;

const MAX_ZERO_STEPS = 64;

export class Coroutine {
  done = false;
  private wait: Wait = null;
  private clock = 0;
  private started = false;

  constructor(private readonly gen: Script) {}

  step(dt: number): void {
    if (this.done) return;
    if (this.started) {
      this.clock += dt;
      const w = this.wait;
      if (typeof w === "number" && this.clock < w) return;
      if (typeof w === "function" && !w()) return;
    }
    this.started = true;
    // 已满足的等待在同一帧内连续推进，但设上限防止脚本死循环卡住主循环。
    for (let i = 0; i < MAX_ZERO_STEPS; i += 1) {
      const result = this.gen.next(dt);
      if (result.done) {
        this.done = true;
        return;
      }
      this.wait = result.value;
      this.clock = 0;
      if (this.wait === null) return;
      if (typeof this.wait === "number" && this.wait > 0) return;
      if (typeof this.wait === "function" && !this.wait()) return;
    }
  }

  cancel(): void {
    if (this.done) return;
    this.done = true;
    try {
      this.gen.return(undefined);
    } catch (error) {
      console.error("[living] action cleanup failed", error);
    }
  }
}

/** 等到谓词成立或超时；返回是否成立。 */
export function* until(predicate: () => boolean, timeout = Number.POSITIVE_INFINITY): Generator<Wait, boolean, number> {
  let t = 0;
  while (!predicate()) {
    if (t >= timeout) return false;
    t += yield null;
  }
  return true;
}

/** 并行执行，全部完成才继续；被取消时一起取消。 */
export function* all(...scripts: Script[]): Script {
  const tasks = scripts.map((script) => new Coroutine(script));
  try {
    let dt = 0;
    for (;;) {
      for (const task of tasks) task.step(dt);
      if (tasks.every((task) => task.done)) return;
      dt = yield null;
    }
  } finally {
    for (const task of tasks) task.cancel();
  }
}

/** 并行执行，任一完成即继续，其余取消。 */
export function* race(...scripts: Script[]): Script {
  const tasks = scripts.map((script) => new Coroutine(script));
  try {
    let dt = 0;
    for (;;) {
      for (const task of tasks) task.step(dt);
      if (tasks.some((task) => task.done)) return;
      dt = yield null;
    }
  } finally {
    for (const task of tasks) task.cancel();
  }
}

export interface RunningAction {
  name: string;
  priority: number;
  task: Coroutine;
  age: number;
}

/** 同一时刻只运行一个“主动作”；高优先级可打断低优先级。 */
export class ActionRunner {
  current: RunningAction | null = null;
  onFinish: ((name: string, cancelled: boolean) => void) | null = null;

  get busy(): boolean {
    return this.current !== null;
  }

  get name(): string | null {
    return this.current?.name ?? null;
  }

  play(name: string, script: Script, priority = 0): boolean {
    if (this.current && this.current.priority > priority) {
      script.return(undefined);
      return false;
    }
    this.cancel();
    this.current = { name, priority, task: new Coroutine(script), age: 0 };
    return true;
  }

  cancel(): void {
    const current = this.current;
    if (!current) return;
    this.current = null;
    current.task.cancel();
    this.onFinish?.(current.name, true);
  }

  step(dt: number): void {
    const current = this.current;
    if (!current) return;
    current.age += dt;
    current.task.step(dt);
    if (current.task.done && this.current === current) {
      this.current = null;
      this.onFinish?.(current.name, false);
    }
  }
}

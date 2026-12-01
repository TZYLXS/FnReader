'use strict';
// 复杂书源解析池：把同步 JS / java.ajax 阻塞隔离到 worker_threads，主事件循环继续响应请求。
const os = require('node:os');
const path = require('node:path');
const { Worker } = require('node:worker_threads');

const WORKER_FILE = path.join(__dirname, 'parse-worker.js');
const METHODS = new Set(['searchSource', 'getBookInfo', 'getToc', 'getContent']);
const configured = Number(process.env.LEGADO_PARSE_WORKERS);
const WORKER_COUNT = Number.isFinite(configured) && configured >= 0
  ? Math.min(8, Math.floor(configured))
  : Math.min(4, Math.max(2, (os.cpus().length || 2) - 1));

// 单个解析任务的最长执行时间：worker 里超时没有中断手段，只能杀掉重建。
// 4.0.18：以前只把含 JS 规则的书源下放 worker，纯 CSS/XPath 规则在主线程同步跑，
// 一旦某条规则在某个页面上自旋，整个事件循环就永久卡死（打开目录为空的书即可触发，
// 表现为 /api/health 超时、SIGTERM 处理不到、最终被应用中心 kill -9）。
// 现在所有书源解析一律下放 worker，主线程只做调度。
const TASK_TIMEOUT_MS = Number(process.env.LEGADO_PARSE_TASK_TIMEOUT_MS || 30000);
function taskTimeout(task) { return (task && task.timeoutMs) || TASK_TIMEOUT_MS; }
const keepMainThread = process.env.LEGADO_PARSE_MAIN_THREAD === '1';

function shouldOffload(source) {
  if (WORKER_COUNT === 0 || !source) return false;
  if (keepMainThread) return false;
  return true;
}

function jsonClone(value) {
  return JSON.parse(JSON.stringify(value));
}

class ParsePool {
  constructor(size) {
    this.size = size;
    this.workers = [];
    this.queue = [];
    this.sequence = 0;
    this.completed = 0;
    this.failed = 0;
    this.timeouts = 0;
    this.closed = false;
    for (let i = 0; i < size; i++) this.addWorker();
  }

  addWorker() {
    const slot = { worker: null, current: null, error: null };
    const worker = new Worker(WORKER_FILE);
    slot.worker = worker;
    this.workers.push(slot);
    worker.on('message', (msg) => {
      const task = slot.current;
      if (!task || !msg || msg.id !== task.id) return;
      slot.current = null;
      if (task.timer) {
        clearTimeout(task.timer);
        task.timer = null;
      }
      if (msg.ok) {
        this.completed++;
        task.resolve(msg.value);
      } else {
        this.failed++;
        const error = new Error(msg.error && msg.error.message ? msg.error.message : '解析 worker 执行失败');
        if (msg.error && msg.error.stack) error.stack = msg.error.stack;
        task.reject(error);
      }
      this.pump();
    });
    worker.on('error', (error) => {
      slot.error = error;
    });
    worker.on('exit', (code) => {
      const index = this.workers.indexOf(slot);
      if (index >= 0) this.workers.splice(index, 1);
      const task = slot.current;
      slot.current = null;
      if (task && task.timer) {
        clearTimeout(task.timer);
        task.timer = null;
      }
      if (task) {
        this.failed++;
        task.reject(slot.error || new Error(`解析 worker 异常退出（code ${code}）`));
      }
      if (!this.closed) {
        try {
          this.addWorker();
        } catch (e) {
          console.error('[parsepool] worker 重建失败：' + (e.message || e));
        }
      }
      this.pump();
    });
    // 服务自身监听端口时保持运行；单独跑测试时 worker 不阻止进程退出。
    worker.unref();
  }

  run(method, args, timeoutMs) {
    if (!METHODS.has(method)) return Promise.reject(new Error('不支持的解析方法: ' + method));
    let payload;
    try {
      payload = jsonClone(args);
    } catch (e) {
      return Promise.reject(new Error('解析参数无法序列化：' + (e.message || e)));
    }
    return new Promise((resolve, reject) => {
      this.queue.push({ id: ++this.sequence, method, args: payload, resolve, reject, timeoutMs });
      this.pump();
    });
  }

  /** 任务超时：worker 里的死循环无法打断，直接终止并重建 */
  killSlot(slot, task, error) {
    if (slot.current !== task) return;
    slot.current = null;
    if (task.timer) {
      clearTimeout(task.timer);
      task.timer = null;
    }
    this.timeouts++;
    task.reject(error);
    try {
      slot.worker.terminate();
    } catch (e) {
      /* terminate 失败也无妨：exit 处理会补齐 */
    }
  }

  pump() {
    if (this.closed) return;
    for (const slot of this.workers) {
      if (slot.current || !this.queue.length) continue;
      const task = this.queue.shift();
      slot.current = task;
      if (taskTimeout(task) > 0) {
        task.timer = setTimeout(
          () => this.killSlot(slot, task, new Error(`书源解析超时（${taskTimeout(task)}ms），已重建解析 worker`)),
          taskTimeout(task)
        );
        if (task.timer.unref) task.timer.unref();
      }
      try {
        slot.worker.postMessage({ id: task.id, method: task.method, args: task.args });
      } catch (e) {
        slot.current = null;
        if (task.timer) {
          clearTimeout(task.timer);
          task.timer = null;
        }
        this.failed++;
        task.reject(e);
      }
    }
  }

  stats() {
    return {
      workers: this.workers.length,
      busy: this.workers.filter((s) => !!s.current).length,
      queued: this.queue.length,
      completed: this.completed,
      failed: this.failed,
      timeouts: this.timeouts,
      taskTimeoutMs: taskTimeout(task),
    };
  }

  close() {
    this.closed = true;
    for (const slot of this.workers) slot.worker.terminate();
    this.workers = [];
    const pending = this.queue.splice(0);
    for (const task of pending) task.reject(new Error('解析池已关闭'));
  }
}

let pool = null;
function getPool() {
  if (WORKER_COUNT === 0) throw new Error('解析 worker 池已禁用');
  if (!pool) pool = new ParsePool(WORKER_COUNT);
  return pool;
}

module.exports = {
  shouldOffload,
  run: (method, args) => getPool().run(method, args),
  stats: () => (pool ? pool.stats() : { workers: 0, busy: 0, queued: 0, completed: 0, failed: 0 }),
  workerCount: WORKER_COUNT,
};

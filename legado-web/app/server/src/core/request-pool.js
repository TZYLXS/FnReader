'use strict';
// 按用途拆分的并发池：搜索 / 正文 / 图片 / 默认，互不抢占
function num(name, dflt) {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : dflt;
}

function createPool(limit) {
  let active = 0;
  const queue = [];
  return {
    acquire() {
      if (active < limit) {
        active++;
        return Promise.resolve();
      }
      return new Promise((resolve) => queue.push(resolve));
    },
    release() {
      const next = queue.shift();
      if (next) next();
      else active--;
    },
    stats() {
      return { limit, active, queued: queue.length };
    },
  };
}

const pools = {
  search: createPool(num('LEGADO_POOL_SEARCH', 12)),
  content: createPool(num('LEGADO_POOL_CONTENT', 6)),
  image: createPool(num('LEGADO_POOL_IMAGE', 4)),
  default: createPool(num('LEGADO_POOL_DEFAULT', 4)),
};

function poolOf(name) {
  return pools[name] || pools.default;
}

module.exports = {
  acquire: (name) => poolOf(name).acquire(),
  release: (name) => poolOf(name).release(),
  stats: () => Object.fromEntries(Object.entries(pools).map(([k, v]) => [k, v.stats()])),
};

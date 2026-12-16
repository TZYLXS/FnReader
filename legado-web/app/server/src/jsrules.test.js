'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { runJs } = require('./jsrules');

test('ordinary book-source helpers still work', () => {
  assert.equal(runJs('1 + 2'), '3');
  assert.equal(runJs('result + key', { result: 'hi', key: '!' }), 'hi!');
  assert.equal(runJs('book.name', { book: { name: '雪中' } }), '雪中');
  assert.equal(runJs('source.bookSourceName', { source: { bookSourceName: '源' } }), '源');
  assert.equal(runJs('java.put("k", "v"); java.get("k")'), 'v');
  assert.equal(runJs('cache.put("k", "v"); cache.get("k")'), 'v');
  assert.equal(runJs('java.md5Encode("a")'), '0cc175b9c0f1b6a831c399e269772661');
  assert.equal(runJs('java.base64Encode("hi")'), 'aGk=');
  assert.equal(runJs('java.base64Decode("aGk=")') , 'hi');
  assert.equal(runJs('java.getString("title")', { getString: (rule) => 'T:' + rule }), 'T:title');
  assert.equal(
    runJs('java.getStringList("x").size()', { getStringList: () => ['a', 'b'] }),
    '2'
  );
  assert.equal(runJs('cookie.getCookie("https://example.com")', { getCookie: () => 'sid=1' }), 'sid=1');
  assert.equal(runJs('typeof __host'), 'undefined');
  assert.equal(runJs('typeof process'), 'undefined');
  assert.equal(runJs('typeof require'), 'undefined');
});

test('sandbox constructor escape cannot reach the host process', () => {
  const attacks = [
    'java.ajax.constructor("return process.versions.node")()',
    'Object.constructor("return process.versions.node")()',
    'this.constructor.constructor("return process.versions.node")()',
    'java.constructor.constructor("return process.versions.node")()',
    '(function(){}).constructor("return process.versions.node")()',
    'eval("1+1")',
  ];
  for (const code of attacks) {
    assert.throws(() => runJs(code), /JS规则执行失败/, code);
    assert.throws(() => runJs(code), (error) => {
      assert.equal(String(error.message).includes(process.versions.node), false, code);
      return true;
    });
  }
});

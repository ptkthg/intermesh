import test from 'node:test';
import assert from 'node:assert/strict';
import {waitTask} from '../workflow.mjs';

const peer = {url: 'http://127.0.0.1:1', tokenEnv: 'WAIT_TEST_TOKEN'};
const timeoutMessage = 'Task job remains persistent; polling deadline exceeded';

function stubPolling(t, ...responses) {
  t.mock.timers.enable({apis: ['Date'], now: 0});
  const previousToken = process.env.WAIT_TEST_TOKEN;
  process.env.WAIT_TEST_TOKEN = 'x'.repeat(40);
  t.after(() => {
    if (previousToken === undefined) delete process.env.WAIT_TEST_TOKEN;
    else process.env.WAIT_TEST_TOKEN = previousToken;
  });

  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    assert.ok(responses.length, 'Unexpected poll');
    const response = responses.shift();
    if (typeof response === 'number') return new Response(null, {status: response});
    return Response.json({id: 'job', state: response});
  });
  const sleeps = [];
  const options = {
    random: () => 0.5,
    sleep: async ms => {
      sleeps.push(ms);
      t.mock.timers.tick(ms);
    },
  };
  return {fetch, sleeps, options};
}

test('polls working tasks with exponential jitter until completion', async t => {
  const {sleeps, options} = stubPolling(t, ...Array(8).fill('working'), 'completed');
  assert.deepEqual(await waitTask(peer, 'job', 10000, options), {id: 'job', state: 'completed'});
  assert.deepEqual(sleeps, [125, 187.5, 281.25, 421.875, 632.8125, 949.21875, 1000, 1000]);
});

test('retries HTTP 429 with capped exponential jitter', async t => {
  const {sleeps, options} = stubPolling(t, 429, 429, 429, 429, 429, 429, 'completed');
  assert.equal((await waitTask(peer, 'job', 30000, options)).state, 'completed');
  assert.deepEqual(sleeps, [500, 1000, 2000, 4000, 7500, 7500]);
});

test('throws immediately on HTTP 500', async t => {
  const {fetch, sleeps, options} = stubPolling(t, 500);
  await assert.rejects(waitTask(peer, 'job', 1000, options), {message: 'Peer HTTP 500'});
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(sleeps, []);
});

test('times out with the exact message when the task stays working', async t => {
  const {fetch, sleeps, options} = stubPolling(t, 'working', 'working');
  await assert.rejects(waitTask(peer, 'job', 200, options), {message: timeoutMessage});
  assert.equal(fetch.mock.callCount(), 2);
  assert.deepEqual(sleeps, [125, 75]);
});

test('rate-limit sleeps never exceed the remaining deadline', async t => {
  const {fetch, sleeps, options} = stubPolling(t, 429, 429);
  await assert.rejects(waitTask(peer, 'job', 650, options), {message: timeoutMessage});
  assert.equal(fetch.mock.callCount(), 2);
  assert.deepEqual(sleeps, [500, 150]);
});

/**
 * Unit tests for the status state machine — the whole of SPEC.md §5's automated
 * test scope, one test per §6 acceptance criterion.
 *
 * Fixed epoch constants throughout, no `Date.now()` and no fake timers: the
 * machine takes `now` as an argument, so time is just data here.
 *
 * Erasable syntax only. `node --test` strips types rather than compiling them.
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { STATUS_CYCLE, type StatusValue } from '@status-cycle/contract';

import {
  advanceStatus,
  createSnapshot,
  nextStatus,
  pause,
  resume,
  stampServerTime,
  tick,
} from './status-machine.ts';

const INTERVAL = 60_000;

/** An arbitrary but fixed instant. Every other timestamp is relative to it. */
const T0 = Date.parse('2026-08-17T12:00:00.000Z');

const iso = (ms: number) => new Date(ms).toISOString();

const booted = () => createSnapshot(T0, INTERVAL);

describe('cycle order', () => {
  test('advances pending -> accepted -> blocked -> pending', () => {
    let snapshot = booted();
    assert.equal(snapshot.status, 'pending');

    // Each tick lands a few ms late, as a real timer would. The next deadline
    // must still sit on the original grid rather than drifting by the lateness.
    snapshot = tick(snapshot, T0 + INTERVAL + 7);
    assert.equal(snapshot.status, 'accepted');
    assert.equal(snapshot.nextChangeAt, iso(T0 + 2 * INTERVAL));

    snapshot = tick(snapshot, T0 + 2 * INTERVAL + 7);
    assert.equal(snapshot.status, 'blocked');
    assert.equal(snapshot.nextChangeAt, iso(T0 + 3 * INTERVAL));

    snapshot = tick(snapshot, T0 + 3 * INTERVAL + 7);
    assert.equal(snapshot.status, 'pending');
    assert.equal(snapshot.nextChangeAt, iso(T0 + 4 * INTERVAL));

    assert.equal(snapshot.isRunning, true);
    assert.equal(snapshot.remainingMs, null);
  });

  test('a tick before the deadline changes nothing', () => {
    const snapshot = booted();
    assert.equal(tick(snapshot, T0 + INTERVAL - 1), snapshot);
  });

  test('nextStatus wraps around the whole of STATUS_CYCLE', () => {
    // Guards the modulo against a future edit to the tuple.
    let status: StatusValue = STATUS_CYCLE[0];
    for (let step = 0; step < STATUS_CYCLE.length; step += 1) {
      assert.equal(status, STATUS_CYCLE[step]);
      status = nextStatus(status);
    }
    assert.equal(status, STATUS_CYCLE[0]);
    assert.equal(advanceStatus(STATUS_CYCLE[0], STATUS_CYCLE.length), STATUS_CYCLE[0]);
  });
});

describe('pause', () => {
  test('captures the time remaining before the next change (§2.3)', () => {
    const paused = pause(booted(), T0 + 20_000);

    assert.equal(paused.isRunning, false);
    assert.equal(paused.remainingMs, INTERVAL - 20_000);
    assert.equal(paused.nextChangeAt, null);
    assert.equal(paused.status, 'pending');
  });

  test('a tick while paused is a no-op (§6)', () => {
    const paused = pause(booted(), T0 + 20_000);

    // Identity, not equality: nothing at all happened.
    assert.equal(tick(paused, T0 + 10 * INTERVAL), paused);
  });

  test('pausing twice is a no-op (§2.8)', () => {
    const paused = pause(booted(), T0 + 20_000);
    const again = pause(paused, T0 + 45_000);

    assert.equal(again, paused);
    assert.equal(again.remainingMs, INTERVAL - 20_000);
  });
});

describe('resume', () => {
  test('restores the captured remainder rather than a fresh interval (§2.3)', () => {
    const paused = pause(booted(), T0 + 20_000);
    const resumeAt = T0 + 5 * INTERVAL;
    const resumed = resume(paused, resumeAt);

    assert.equal(resumed.isRunning, true);
    assert.equal(resumed.remainingMs, null);
    assert.equal(resumed.status, 'pending');
    assert.equal(resumed.nextChangeAt, iso(resumeAt + 40_000));

    // 40s of remainder, not a fresh 60s: due at +40000, not before, not at +60000.
    assert.equal(tick(resumed, resumeAt + 39_999), resumed);
    assert.equal(tick(resumed, resumeAt + 40_000).status, 'accepted');
  });

  test('resuming twice is a no-op (§2.8)', () => {
    const resumeAt = T0 + 5 * INTERVAL;
    const resumed = resume(pause(booted(), T0 + 20_000), resumeAt);
    const again = resume(resumed, resumeAt + 1_000);

    assert.equal(again, resumed);
    assert.equal(again.nextChangeAt, iso(resumeAt + 40_000));
  });

  test('a resume on a running cycle leaves the deadline alone', () => {
    const snapshot = booted();
    assert.equal(resume(snapshot, T0 + 30_000), snapshot);
  });
});

describe('the timer boundary', () => {
  test('pausing exactly on the deadline clamps the remainder to 0 (§2.3)', () => {
    const paused = pause(booted(), T0 + INTERVAL);

    assert.equal(paused.remainingMs, 0);
    assert.equal(paused.nextChangeAt, null);
    assert.equal(paused.status, 'pending');
  });

  test('pausing after a due-but-unticked change never goes negative (§2.3)', () => {
    const paused = pause(booted(), T0 + INTERVAL + 5_000);

    assert.equal(paused.remainingMs, 0);
    assert.equal(paused.status, 'pending');
  });

  for (const [label, pauseAt] of [
    ['on the deadline', T0 + INTERVAL],
    ['past the deadline', T0 + INTERVAL + 5_000],
  ] as const) {
    test(`resuming a cycle paused ${label} transitions immediately (§2.3)`, () => {
      const paused = pause(booted(), pauseAt);
      const resumeAt = T0 + 10 * INTERVAL;
      const resumed = resume(paused, resumeAt);

      // The remainder was spent, so resume advances the status itself rather
      // than arming a zero-length timer.
      assert.equal(resumed.status, 'accepted');
      assert.equal(resumed.isRunning, true);
      assert.equal(resumed.remainingMs, null);
      assert.equal(resumed.nextChangeAt, iso(resumeAt + INTERVAL));
    });
  }
});

describe('catching up', () => {
  test('several missed intervals resolve in one tick, still on the grid (§2.4)', () => {
    // Boot deadline is T0 + INTERVAL; wake up three intervals and change late.
    const wakeAt = T0 + 4 * INTERVAL + 1_500;
    const caughtUp = tick(booted(), wakeAt);

    // Four deadlines passed: pending -> accepted -> blocked -> pending -> accepted.
    assert.equal(caughtUp.status, 'accepted');
    assert.equal(caughtUp.nextChangeAt, iso(T0 + 5 * INTERVAL));
    assert.ok(Date.parse(caughtUp.nextChangeAt ?? '') > wakeAt, 'deadline must be in the future');
  });
});

describe('serverTime', () => {
  test('is written only by stampServerTime (§3)', () => {
    const snapshot = booted();
    const paused = pause(snapshot, T0 + 20_000);
    const resumed = resume(paused, T0 + 5 * INTERVAL);
    const ticked = tick(booted(), T0 + INTERVAL);

    // Transitions carry it through untouched; send time is the edge's job.
    assert.equal(paused.serverTime, snapshot.serverTime);
    assert.equal(resumed.serverTime, snapshot.serverTime);
    assert.equal(ticked.serverTime, snapshot.serverTime);

    const sent = stampServerTime(resumed, T0 + 6 * INTERVAL);
    assert.equal(sent.serverTime, iso(T0 + 6 * INTERVAL));
    assert.equal(sent.status, resumed.status);
    assert.equal(sent.nextChangeAt, resumed.nextChangeAt);
  });
});

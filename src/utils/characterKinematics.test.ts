import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computePerformerGroove,
  solveTwoBoneIK,
  type PerformerGrooveState,
  type Vec3Like,
} from './characterKinematics.ts';

function dist(a: Vec3Like, b: Vec3Like): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

describe('solveTwoBoneIK', () => {
  it('preserves exact segment lengths for reachable targets and bends toward pole direction', () => {
    const shoulder = { x: 1.4, y: 0.6, z: -1.1 };
    const wrist = { x: -0.6, y: 0.0, z: -0.2 };
    const pole = { x: -0.2, y: -1.0, z: -0.5 };
    const elbow = { x: 0, y: 0, z: 0 };
    const clamped = { x: 0, y: 0, z: 0 };

    const L1 = 1.9;
    const L2 = 1.8;
    solveTwoBoneIK(shoulder, wrist, pole, L1, L2, elbow, clamped);

    assert.ok(Math.abs(dist(shoulder, elbow) - L1) < 1e-4, 'upper arm length preserved');
    assert.ok(Math.abs(dist(elbow, clamped) - L2) < 1e-4, 'forearm length preserved');
    assert.ok(dist(wrist, clamped) < 1e-4, 'reachable target not clamped');
    assert.ok(elbow.y < shoulder.y, 'elbow bends downward toward pole vector');
  });

  it('safely clamps unreachable targets without producing NaN', () => {
    const shoulder = { x: 0, y: 0, z: 0 };
    const farTarget = { x: 10, y: 0, z: 0 };
    const pole = { x: 0, y: -1, z: 0 };
    const elbow = { x: 0, y: 0, z: 0 };
    const clamped = { x: 0, y: 0, z: 0 };

    solveTwoBoneIK(shoulder, farTarget, pole, 1.5, 1.4, elbow, clamped);

    assert.ok(Number.isFinite(elbow.x) && Number.isFinite(elbow.y) && Number.isFinite(elbow.z));
    assert.ok(dist(shoulder, clamped) <= 2.9001);
    assert.ok(Math.abs(dist(shoulder, elbow) - 1.5) < 1e-4);
    assert.ok(Math.abs(dist(elbow, clamped) - 1.4) < 1e-4);
  });

  it('handles collinear pole vectors cleanly', () => {
    const shoulder = { x: 0, y: 0, z: 0 };
    const wrist = { x: 0, y: -2, z: 0 };
    const collinearPole = { x: 0, y: -1, z: 0 };
    const elbow = { x: 0, y: 0, z: 0 };

    solveTwoBoneIK(shoulder, wrist, collinearPole, 1.4, 1.4, elbow);
    assert.ok(Number.isFinite(elbow.x) && Number.isFinite(elbow.y) && Number.isFinite(elbow.z));
    assert.ok(Math.abs(dist(shoulder, elbow) - 1.4) < 1e-4);
  });
});

describe('computePerformerGroove', () => {
  it('produces periodic beat-synced head nod and torso sway while playing', () => {
    const s1: PerformerGrooveState = {
      torsoPitch: 0,
      torsoRoll: 0,
      torsoYaw: 0,
      headNod: 0,
      headYaw: 0,
      chestBob: 0,
    };
    const s2 = { ...s1 };

    computePerformerGroove(0.0, 120, true, 3, s1);
    computePerformerGroove(0.25, 120, true, 3, s2); // half beat later at 120 BPM

    assert.notEqual(s1.headNod, s2.headNod);
    assert.ok(s1.headYaw > 0.1, 'guitarist turns slightly toward fretting hand');
  });

  it('keeps idle posture calm and finite when paused', () => {
    const idle: PerformerGrooveState = {
      torsoPitch: 0,
      torsoRoll: 0,
      torsoYaw: 0,
      headNod: 0,
      headYaw: 0,
      chestBob: 0,
    };
    computePerformerGroove(1.5, 96, false, 7, idle);
    assert.ok(Number.isFinite(idle.torsoPitch));
    assert.ok(Math.abs(idle.torsoRoll) < 0.03);
  });
});

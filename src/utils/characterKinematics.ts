export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface PerformerGrooveState {
  torsoPitch: number;
  torsoRoll: number;
  torsoYaw: number;
  headNod: number;
  headYaw: number;
  chestBob: number;
}

/**
 * Analytical two-bone IK solver with zero heap allocations.
 * Solves elbow position for shoulder -> elbow -> wrist given a preferred pole direction.
 */
export function solveTwoBoneIK(
  shoulder: Readonly<Vec3Like>,
  target: Readonly<Vec3Like>,
  poleDir: Readonly<Vec3Like>,
  upperLen: number,
  lowerLen: number,
  outElbow: Vec3Like,
  outClampedTarget?: Vec3Like,
): void {
  const dx = target.x - shoulder.x;
  const dy = target.y - shoulder.y;
  const dz = target.z - shoulder.z;
  const rawDist = Math.hypot(dx, dy, dz);

  const minDist = Math.max(0.05, Math.abs(upperLen - lowerLen) + 0.02);
  const maxDist = Math.max(minDist + 0.05, upperLen + lowerLen - 0.005);

  let dirX = 0;
  let dirY = -1;
  let dirZ = 0;
  if (rawDist > 1e-6) {
    dirX = dx / rawDist;
    dirY = dy / rawDist;
    dirZ = dz / rawDist;
  }

  const clampedDist = Math.min(maxDist, Math.max(minDist, rawDist));
  if (outClampedTarget) {
    outClampedTarget.x = shoulder.x + dirX * clampedDist;
    outClampedTarget.y = shoulder.y + dirY * clampedDist;
    outClampedTarget.z = shoulder.z + dirZ * clampedDist;
  }

  // Project pole vector onto plane perpendicular to shoulder -> target axis
  const dot = poleDir.x * dirX + poleDir.y * dirY + poleDir.z * dirZ;
  let bendX = poleDir.x - dirX * dot;
  let bendY = poleDir.y - dirY * dot;
  let bendZ = poleDir.z - dirZ * dot;
  let bendLen = Math.hypot(bendX, bendY, bendZ);

  if (bendLen < 1e-5) {
    // Fallback orthogonal axis if pole is collinear with bone axis
    const upX = Math.abs(dirY) < 0.9 ? 0 : 1;
    const upY = Math.abs(dirY) < 0.9 ? 1 : 0;
    const upZ = 0;
    bendX = upY * dirZ - upZ * dirY;
    bendY = upZ * dirX - upX * dirZ;
    bendZ = upX * dirY - upY * dirX;
    bendLen = Math.hypot(bendX, bendY, bendZ) || 1;
  }

  bendX /= bendLen;
  bendY /= bendLen;
  bendZ /= bendLen;

  // Law of cosines for triangle (upperLen, lowerLen, clampedDist)
  const cosAngle = Math.min(
    1,
    Math.max(
      -1,
      (upperLen * upperLen + clampedDist * clampedDist - lowerLen * lowerLen) /
        (2 * upperLen * clampedDist),
    ),
  );
  const sinAngle = Math.sqrt(Math.max(0, 1 - cosAngle * cosAngle));

  const along = upperLen * cosAngle;
  const out = upperLen * sinAngle;

  outElbow.x = shoulder.x + dirX * along + bendX * out;
  outElbow.y = shoulder.y + dirY * along + bendY * out;
  outElbow.z = shoulder.z + dirZ * along + bendZ * out;
}

/**
 * Computes subtle beat-synchronized torso and head motion for the 3D guitarist.
 */
export function computePerformerGroove(
  timeSec: number,
  tempoBpm: number,
  isPlaying: boolean,
  leftAnchorFret: number,
  out: PerformerGrooveState,
): PerformerGrooveState {
  const safeBpm = Math.max(40, Math.min(240, tempoBpm || 96));
  const beatPhase = (timeSec * safeBpm) / 60;
  const twoPiBeat = beatPhase * Math.PI * 2;
  const halfBeat = beatPhase * Math.PI;

  // Subtle focus look toward fretting hand when shifting higher/lower on neck
  const fretNorm = Math.max(0, Math.min(1, (leftAnchorFret - 1) / 11));
  const targetLookYaw = 0.24 - fretNorm * 0.14;

  if (!isPlaying) {
    // Gentle idle studio breathing
    const breath = Math.sin(timeSec * 1.4);
    out.torsoPitch = 0.045 + breath * 0.008;
    out.torsoRoll = 0.015;
    out.torsoYaw = 0.05;
    out.headNod = 0.14 + breath * 0.012;
    out.headYaw = targetLookYaw;
    out.chestBob = breath * 0.008;
    return out;
  }

  const groovePulse = Math.sin(twoPiBeat);
  const swayPulse = Math.sin(halfBeat);

  out.torsoPitch = 0.065 + groovePulse * 0.022;
  out.torsoRoll = swayPulse * 0.032;
  out.torsoYaw = 0.055 + swayPulse * 0.026;
  out.headNod = 0.16 + Math.sin(twoPiBeat - 0.35) * 0.055;
  out.headYaw = targetLookYaw + swayPulse * 0.045;
  out.chestBob = groovePulse * 0.016;
  return out;
}

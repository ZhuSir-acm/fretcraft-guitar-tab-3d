import * as THREE from 'three';
import {
  computePerformerGroove,
  solveTwoBoneIK,
  type PerformerGrooveState,
} from '../utils/characterKinematics';

export const STAGE_FLOOR_Y = -2.06;

const LEFT_UPPER_ARM_LEN = 1.42;
const LEFT_FOREARM_LEN = 1.38;
const RIGHT_UPPER_ARM_LEN = 1.42;
const RIGHT_FOREARM_LEN = 1.24;

// Pre-allocated scratch math objects (Zero GC in render loop)
const _leftShoulderWorld = new THREE.Vector3();
const _rightShoulderWorld = new THREE.Vector3();
const _leftElbowWorld = new THREE.Vector3();
const _rightElbowWorld = new THREE.Vector3();
const _leftTargetClamped = new THREE.Vector3();
const _rightTargetClamped = new THREE.Vector3();
const _leftPole = new THREE.Vector3(-0.34, -0.92, -0.25);
const _rightPole = new THREE.Vector3(0.86, 0.18, 0.55);
const _segmentVec = new THREE.Vector3();
const _upAxis = new THREE.Vector3(0, 1, 0);
const _quat = new THREE.Quaternion();

interface LimbSegment {
  group: THREE.Group;
  length: number;
}

export class GuitaristRig {
  public readonly root = new THREE.Group();

  private stoolGroup = new THREE.Group();
  private characterGroup = new THREE.Group();
  private torsoPivot = new THREE.Group();
  private headPivot = new THREE.Group();

  private leftShoulderAnchor = new THREE.Object3D();
  private rightShoulderAnchor = new THREE.Object3D();

  private leftUpperArm!: LimbSegment;
  private leftForearm!: LimbSegment;
  private leftElbowCap!: THREE.Mesh;

  private rightUpperArm!: LimbSegment;
  private rightForearm!: LimbSegment;
  private rightElbowCap!: THREE.Mesh;

  private grooveState: PerformerGrooveState = {
    torsoPitch: 0.04,
    torsoRoll: 0.01,
    torsoYaw: 0.04,
    headNod: 0.14,
    headYaw: 0.18,
    chestBob: 0,
  };

  private simTime = 0;

  constructor(isSoftwareGl: boolean) {
    this.buildStool(isSoftwareGl);
    this.buildPerformerBody(isSoftwareGl);
    this.buildArticulatedArms(isSoftwareGl);
    this.root.add(this.stoolGroup);
    this.root.add(this.characterGroup);
  }

  public setVisible(visible: boolean) {
    this.root.visible = visible;
  }

  private buildStool(isSoftwareGl: boolean) {
    // Stage floor at y = -2.06; seat cushion sits directly under pelvis around y = -0.96
    this.stoolGroup.position.set(1.95, STAGE_FLOOR_Y, -1.28);

    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x262528,
      metalness: 0.78,
      roughness: 0.3,
    });
    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xcbd2da,
      metalness: 0.9,
      roughness: 0.18,
    });
    const leatherMat = new THREE.MeshStandardMaterial({
      color: 0x2d1d15,
      roughness: 0.6,
      metalness: 0.05,
    });
    const rubberMat = new THREE.MeshStandardMaterial({
      color: 0x111111,
      roughness: 0.92,
      metalness: 0.02,
    });

    // Cushion top at local y = 1.10 (world y = -0.96)
    const cushion = new THREE.Mesh(
      new THREE.CylinderGeometry(0.66, 0.68, 0.16, 26),
      leatherMat,
    );
    cushion.position.y = 1.02;
    cushion.castShadow = !isSoftwareGl;
    cushion.receiveShadow = !isSoftwareGl;
    this.stoolGroup.add(cushion);

    const piping = new THREE.Mesh(
      new THREE.TorusGeometry(0.66, 0.026, 8, 28),
      leatherMat,
    );
    piping.rotation.x = Math.PI / 2;
    piping.position.y = 1.09;
    this.stoolGroup.add(piping);

    const underPlate = new THREE.Mesh(
      new THREE.CylinderGeometry(0.55, 0.52, 0.05, 20),
      frameMat,
    );
    underPlate.position.y = 0.92;
    this.stoolGroup.add(underPlate);

    // 4 flared steel legs anchored flush on floor (local y = 0)
    const legGeo = new THREE.CylinderGeometry(0.034, 0.026, 1.0, 10);
    const footGeo = new THREE.CylinderGeometry(0.044, 0.05, 0.045, 12);
    for (let i = 0; i < 4; i++) {
      const angle = (i * Math.PI) / 2 + Math.PI / 4;
      const topR = 0.42;
      const botR = 0.62;
      const topPos = new THREE.Vector3(Math.cos(angle) * topR, 0.92, Math.sin(angle) * topR);
      const botPos = new THREE.Vector3(Math.cos(angle) * botR, 0.02, Math.sin(angle) * botR);

      const leg = new THREE.Mesh(legGeo, frameMat);
      leg.position.copy(topPos).lerp(botPos, 0.5);
      leg.quaternion.setFromUnitVectors(
        _upAxis,
        botPos.clone().sub(topPos).normalize(),
      );
      leg.castShadow = !isSoftwareGl;
      this.stoolGroup.add(leg);

      const foot = new THREE.Mesh(footGeo, rubberMat);
      foot.position.set(botPos.x, 0.022, botPos.z);
      this.stoolGroup.add(foot);
    }

    const footRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.54, 0.022, 8, 28),
      chromeMat,
    );
    footRing.rotation.x = Math.PI / 2;
    footRing.position.y = 0.34;
    this.stoolGroup.add(footRing);
  }

  private buildPerformerBody(isSoftwareGl: boolean) {
    const skinMat = new THREE.MeshStandardMaterial({
      color: 0xd4aa8a,
      roughness: 0.56,
      metalness: 0.03,
    });
    const shirtMat = new THREE.MeshStandardMaterial({
      color: 0xe6dfd3,
      roughness: 0.86,
      metalness: 0.02,
    });
    const jacketMat = new THREE.MeshStandardMaterial({
      color: 0x2c383b,
      roughness: 0.78,
      metalness: 0.04,
    });
    const denimMat = new THREE.MeshStandardMaterial({
      color: 0x243040,
      roughness: 0.85,
      metalness: 0.03,
    });
    const leatherBootMat = new THREE.MeshStandardMaterial({
      color: 0x3e2618,
      roughness: 0.44,
      metalness: 0.08,
    });
    const soleMat = new THREE.MeshStandardMaterial({
      color: 0x151311,
      roughness: 0.88,
      metalness: 0.05,
    });
    const hairMat = new THREE.MeshStandardMaterial({
      color: 0x221914,
      roughness: 0.72,
      metalness: 0.06,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xd9a85c,
      roughness: 0.28,
      metalness: 0.85,
    });

    // --- 1. SEATED PELVIS, LEGS & BOOTS ---
    const pelvis = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.42, 0.62, 8, 16),
      denimMat,
    );
    pelvis.rotation.z = Math.PI / 2;
    pelvis.scale.set(1.0, 1.0, 0.78);
    pelvis.position.set(1.95, -0.82, -1.20);
    pelvis.castShadow = !isSoftwareGl;
    this.characterGroup.add(pelvis);

    const belt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.54, 0.56, 0.1, 18),
      leatherBootMat,
    );
    belt.scale.set(1.22, 1, 0.72);
    belt.position.set(1.95, -0.71, -1.18);
    this.characterGroup.add(belt);

    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.09, 0.05), brassMat);
    buckle.position.set(1.95, -0.71, -0.79);
    this.characterGroup.add(buckle);

    const addSeatedLeg = (
      hip: THREE.Vector3,
      knee: THREE.Vector3,
      ankle: THREE.Vector3,
      footYaw: number,
    ) => {
      const thighVec = knee.clone().sub(hip);
      const thighLen = thighVec.length();
      const thigh = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.22, Math.max(0.25, thighLen - 0.14), 8, 14),
        denimMat,
      );
      thigh.position.copy(hip).lerp(knee, 0.5);
      thigh.quaternion.setFromUnitVectors(_upAxis, thighVec.normalize());
      thigh.castShadow = !isSoftwareGl;
      thigh.receiveShadow = !isSoftwareGl;
      this.characterGroup.add(thigh);

      const kneeCap = new THREE.Mesh(new THREE.SphereGeometry(0.21, 12, 12), denimMat);
      kneeCap.position.copy(knee);
      kneeCap.castShadow = !isSoftwareGl;
      this.characterGroup.add(kneeCap);

      const shinVec = ankle.clone().sub(knee);
      const shinLen = shinVec.length();
      const shin = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.175, Math.max(0.25, shinLen - 0.12), 8, 14),
        denimMat,
      );
      shin.position.copy(knee).lerp(ankle, 0.5);
      shin.quaternion.setFromUnitVectors(_upAxis, shinVec.normalize());
      shin.castShadow = !isSoftwareGl;
      this.characterGroup.add(shin);

      // Chelsea boot flush at STAGE_FLOOR_Y (-2.06)
      const bootGroup = new THREE.Group();
      bootGroup.position.set(ankle.x, STAGE_FLOOR_Y, ankle.z);
      bootGroup.rotation.y = footYaw;

      const bootSole = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.065, 0.54), soleMat);
      bootSole.position.set(0, 0.032, 0.11);
      bootGroup.add(bootSole);

      const bootUpper = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.13, 0.28, 6, 12),
        leatherBootMat,
      );
      bootUpper.rotation.x = Math.PI / 2;
      bootUpper.position.set(0, 0.13, 0.14);
      bootUpper.scale.set(0.95, 1, 0.78);
      bootUpper.castShadow = !isSoftwareGl;
      bootGroup.add(bootUpper);

      const bootCuff = new THREE.Mesh(
        new THREE.CylinderGeometry(0.145, 0.15, 0.22, 12),
        leatherBootMat,
      );
      bootCuff.position.set(0, 0.21, 0.0);
      bootGroup.add(bootCuff);

      this.characterGroup.add(bootGroup);
    };

    // Right thigh supports guitar waist (top surface y ≈ -0.68)
    addSeatedLeg(
      new THREE.Vector3(2.38, -0.86, -1.12),
      new THREE.Vector3(2.64, -0.92, -0.15),
      new THREE.Vector3(2.68, -1.86, -0.12),
      0.1,
    );
    // Left thigh angled gracefully outward
    addSeatedLeg(
      new THREE.Vector3(1.52, -0.86, -1.12),
      new THREE.Vector3(1.02, -0.94, -0.22),
      new THREE.Vector3(0.98, -1.86, -0.20),
      -0.22,
    );

    // --- 2. ADULT-PROPORTIONED TORSO, JACKET & GUITAR STRAP ---
    // Pelvis top at y = -0.70, shoulders rise up to world y ≈ +0.96, head top up to y ≈ +2.06
    this.torsoPivot.position.set(1.95, -0.70, -1.14);
    this.characterGroup.add(this.torsoPivot);

    const shirtChest = new THREE.Mesh(
      new THREE.CylinderGeometry(0.62, 0.50, 1.66, 20),
      shirtMat,
    );
    shirtChest.scale.set(1.06, 1, 0.56);
    shirtChest.position.set(0, 0.86, 0.04);
    shirtChest.castShadow = !isSoftwareGl;
    this.torsoPivot.add(shirtChest);

    const shoulderBridge = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.28, 1.46, 8, 16),
      jacketMat,
    );
    shoulderBridge.rotation.z = Math.PI / 2;
    shoulderBridge.scale.set(1.0, 1.0, 0.88);
    shoulderBridge.position.set(0, 1.54, 0.02);
    shoulderBridge.castShadow = !isSoftwareGl;
    this.torsoPivot.add(shoulderBridge);

    for (const side of [-1, 1] as const) {
      const panel = new THREE.Mesh(
        new THREE.BoxGeometry(0.46, 1.58, 0.72),
        jacketMat,
      );
      panel.position.set(side * 0.42, 0.84, 0.03);
      panel.rotation.z = side * -0.05;
      panel.castShadow = !isSoftwareGl;
      this.torsoPivot.add(panel);

      const lapel = new THREE.Mesh(
        new THREE.BoxGeometry(0.22, 0.34, 0.16),
        jacketMat,
      );
      lapel.position.set(side * 0.25, 1.58, 0.32);
      lapel.rotation.z = side * 0.28;
      lapel.rotation.x = -0.22;
      this.torsoPivot.add(lapel);

      const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.025, 10), brassMat);
      btn.rotation.x = Math.PI / 2;
      btn.position.set(side * 0.28, 1.16, 0.40);
      this.torsoPivot.add(btn);
    }

    const backPanel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.66, 0.54, 1.64, 18, 1, false, Math.PI * 0.55, Math.PI * 0.9),
      jacketMat,
    );
    backPanel.scale.set(1.16, 1, 0.66);
    backPanel.position.set(0, 0.86, 0.01);
    this.torsoPivot.add(backPanel);

    // Leather guitar strap over left shoulder
    const strapCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.74, 1.78, 0.22),
      new THREE.Vector3(-0.56, 1.86, -0.06),
      new THREE.Vector3(-0.08, 1.32, -0.34),
      new THREE.Vector3(0.56, 0.58, -0.32),
    ]);
    const strap = new THREE.Mesh(
      new THREE.TubeGeometry(strapCurve, 18, 0.055, 6, false),
      leatherBootMat,
    );
    strap.scale.set(1, 1, 0.55);
    this.torsoPivot.add(strap);

    // Shoulder anchors tucked seamlessly into jacket yoke
    this.leftShoulderAnchor.position.set(-0.96, 1.48, 0.06);
    this.rightShoulderAnchor.position.set(0.96, 1.50, 0.14);
    this.torsoPivot.add(this.leftShoulderAnchor, this.rightShoulderAnchor);

    // --- 3. NECK, EXPRESSIVE HEAD, HAIR & STUDIO MONITOR HEADPHONES ---
    const neck = new THREE.Mesh(
      new THREE.CylinderGeometry(0.185, 0.22, 0.44, 16),
      skinMat,
    );
    neck.position.set(0, 1.84, 0.07);
    this.torsoPivot.add(neck);

    this.headPivot.position.set(0, 2.02, 0.10);
    this.torsoPivot.add(this.headPivot);

    const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.41, 24, 20), skinMat);
    cranium.scale.set(0.92, 1.08, 0.96);
    cranium.position.set(0, 0.32, 0);
    cranium.castShadow = !isSoftwareGl;
    this.headPivot.add(cranium);

    const jaw = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.24, 0.15, 8, 14),
      skinMat,
    );
    jaw.scale.set(1.0, 0.95, 0.96);
    jaw.position.set(0, 0.12, 0.06);
    this.headPivot.add(jaw);

    const nose = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.046, 0.10, 6, 10),
      skinMat,
    );
    nose.position.set(0, 0.28, 0.38);
    nose.rotation.x = -0.22;
    this.headPivot.add(nose);

    for (const side of [-1, 1] as const) {
      const ear = new THREE.Mesh(new THREE.SphereGeometry(0.082, 10, 10), skinMat);
      ear.scale.set(0.52, 1.05, 0.72);
      ear.position.set(side * 0.375, 0.28, 0.0);
      this.headPivot.add(ear);
    }

    const eyeWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf6f3ee, roughness: 0.3 });
    const irisMat = new THREE.MeshStandardMaterial({ color: 0x1d1612, roughness: 0.2 });
    const mouthMat = new THREE.MeshStandardMaterial({ color: 0x9e6352, roughness: 0.55 });
    for (const side of [-1, 1] as const) {
      const eyeBg = new THREE.Mesh(new THREE.SphereGeometry(0.046, 12, 10), eyeWhiteMat);
      eyeBg.scale.set(1.15, 0.78, 0.6);
      eyeBg.position.set(side * 0.135, 0.345, 0.34);
      this.headPivot.add(eyeBg);

      const iris = new THREE.Mesh(new THREE.SphereGeometry(0.028, 10, 10), irisMat);
      iris.position.set(side * 0.135, 0.345, 0.365);
      this.headPivot.add(iris);

      const brow = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.028, 0.036), hairMat);
      brow.position.set(side * 0.138, 0.42, 0.352);
      brow.rotation.z = side * -0.08;
      this.headPivot.add(brow);
    }

    // Subtle relaxed expression mouth
    const mouth = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.018, 0.11, 4, 8),
      mouthMat,
    );
    mouth.rotation.z = Math.PI / 2;
    mouth.position.set(0, 0.13, 0.35);
    this.headPivot.add(mouth);

    // Layered swept hair silhouette cleanly above eyebrows & eyes
    const hairCrown = new THREE.Mesh(
      new THREE.SphereGeometry(0.425, 22, 18, 0, Math.PI * 2, 0, Math.PI * 0.45),
      hairMat,
    );
    hairCrown.scale.set(0.95, 1.04, 1.02);
    hairCrown.position.set(0, 0.39, -0.04);
    hairCrown.rotation.x = -0.35;
    hairCrown.castShadow = !isSoftwareGl;
    this.headPivot.add(hairCrown);

    const hairFrontWave = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.12, 0.34, 6, 12),
      hairMat,
    );
    hairFrontWave.rotation.z = 1.34;
    hairFrontWave.rotation.y = 0.22;
    hairFrontWave.scale.set(1.0, 1.0, 0.72);
    hairFrontWave.position.set(0.05, 0.67, 0.14);
    this.headPivot.add(hairFrontWave);

    const hairBack = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.28, 0.28, 8, 12),
      hairMat,
    );
    hairBack.position.set(0, 0.26, -0.22);
    hairBack.scale.set(1.10, 1, 0.72);
    this.headPivot.add(hairBack);

    // Studio monitoring headphones resting around neck
    const hpBandMat = new THREE.MeshStandardMaterial({
      color: 0x1c1b1a,
      roughness: 0.42,
      metalness: 0.35,
    });
    const hpCupMat = new THREE.MeshStandardMaterial({
      color: 0x151414,
      roughness: 0.55,
      metalness: 0.1,
    });
    const neckPhones = new THREE.Group();
    neckPhones.position.set(0, 1.72, 0.10);
    neckPhones.rotation.x = 0.55;
    const band = new THREE.Mesh(
      new THREE.TorusGeometry(0.28, 0.028, 8, 22, Math.PI * 1.3),
      hpBandMat,
    );
    band.rotation.x = Math.PI / 2;
    band.rotation.z = -Math.PI * 0.15;
    neckPhones.add(band);
    for (const side of [-1, 1] as const) {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.10, 0.07, 14), hpCupMat);
      cup.rotation.z = Math.PI / 2;
      cup.position.set(side * 0.27, -0.02, 0.18);
      neckPhones.add(cup);

      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.01, 6, 16), brassMat);
      ring.rotation.y = Math.PI / 2;
      ring.position.set(side * 0.305, -0.02, 0.18);
      neckPhones.add(ring);
    }
    this.torsoPivot.add(neckPhones);
  }

  private createLimbSegment(
    length: number,
    radiusTop: number,
    radiusBottom: number,
    mat: THREE.Material,
    isSoftwareGl: boolean,
    withCuffMat?: THREE.Material,
  ): LimbSegment {
    const group = new THREE.Group();
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(radiusTop, radiusBottom, length, 14),
      mat,
    );
    mesh.position.y = length * 0.5;
    mesh.castShadow = !isSoftwareGl;
    group.add(mesh);

    if (withCuffMat) {
      const sleeveLen = length * 0.34;
      const sleeve = new THREE.Mesh(
        new THREE.CylinderGeometry(radiusBottom * 1.16, radiusBottom * 1.28, sleeveLen, 14),
        withCuffMat,
      );
      sleeve.position.y = sleeveLen * 0.5;
      sleeve.castShadow = !isSoftwareGl;
      group.add(sleeve);

      const cuff = new THREE.Mesh(
        new THREE.TorusGeometry(radiusBottom * 1.17, 0.028, 6, 16),
        withCuffMat,
      );
      cuff.rotation.x = Math.PI / 2;
      cuff.position.y = sleeveLen;
      group.add(cuff);
    }

    return { group, length };
  }

  private buildArticulatedArms(isSoftwareGl: boolean) {
    const skinMat = new THREE.MeshStandardMaterial({
      color: 0xcfa98a,
      roughness: 0.54,
      metalness: 0.04,
    });
    const jacketMat = new THREE.MeshStandardMaterial({
      color: 0x2c383b,
      roughness: 0.78,
      metalness: 0.04,
    });

    // Left Arm (Fretting arm)
    this.leftUpperArm = this.createLimbSegment(
      LEFT_UPPER_ARM_LEN,
      0.16,
      0.195,
      jacketMat,
      isSoftwareGl,
    );
    this.leftForearm = this.createLimbSegment(
      LEFT_FOREARM_LEN,
      0.072,
      0.118,
      skinMat,
      isSoftwareGl,
      jacketMat,
    );
    this.leftElbowCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.165, 12, 12),
      jacketMat,
    );

    // Right Arm (Picking arm draping smoothly across upper-right bout)
    this.rightUpperArm = this.createLimbSegment(
      RIGHT_UPPER_ARM_LEN,
      0.162,
      0.198,
      jacketMat,
      isSoftwareGl,
    );
    this.rightForearm = this.createLimbSegment(
      RIGHT_FOREARM_LEN,
      0.074,
      0.12,
      skinMat,
      isSoftwareGl,
      jacketMat,
    );
    this.rightElbowCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.168, 12, 12),
      jacketMat,
    );

    const leftShoulderCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.21, 12, 12),
      jacketMat,
    );
    const rightShoulderCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.215, 12, 12),
      jacketMat,
    );
    this.leftShoulderAnchor.add(leftShoulderCap);
    this.rightShoulderAnchor.add(rightShoulderCap);

    this.characterGroup.add(
      this.leftUpperArm.group,
      this.leftElbowCap,
      this.leftForearm.group,
      this.rightUpperArm.group,
      this.rightElbowCap,
      this.rightForearm.group,
    );
  }

  private orientSegment(
    seg: LimbSegment,
    start: THREE.Vector3,
    end: THREE.Vector3,
  ) {
    seg.group.position.copy(start);
    _segmentVec.subVectors(end, start);
    const dist = _segmentVec.length();
    if (dist > 1e-5) {
      _segmentVec.divideScalar(dist);
      _quat.setFromUnitVectors(_upAxis, _segmentVec);
      seg.group.quaternion.copy(_quat);
      seg.group.scale.set(1, dist / seg.length, 1);
    }
  }

  public update(
    dt: number,
    isPlaying: boolean,
    tempoBpm: number,
    leftAnchorFret: number,
    leftWristWorld: THREE.Vector3,
    rightWristWorld: THREE.Vector3,
  ) {
    if (!this.root.visible) return;
    this.simTime += dt;

    computePerformerGroove(
      this.simTime,
      tempoBpm,
      isPlaying,
      leftAnchorFret,
      this.grooveState,
    );

    const kPose = 1 - Math.exp(-9 * dt);
    this.torsoPivot.rotation.x = THREE.MathUtils.lerp(
      this.torsoPivot.rotation.x,
      this.grooveState.torsoPitch,
      kPose,
    );
    this.torsoPivot.rotation.z = THREE.MathUtils.lerp(
      this.torsoPivot.rotation.z,
      this.grooveState.torsoRoll,
      kPose,
    );
    this.torsoPivot.rotation.y = THREE.MathUtils.lerp(
      this.torsoPivot.rotation.y,
      this.grooveState.torsoYaw,
      kPose,
    );
    this.torsoPivot.position.y = THREE.MathUtils.lerp(
      this.torsoPivot.position.y,
      -0.70 + this.grooveState.chestBob,
      kPose,
    );

    this.headPivot.rotation.x = THREE.MathUtils.lerp(
      this.headPivot.rotation.x,
      this.grooveState.headNod,
      kPose,
    );
    this.headPivot.rotation.y = THREE.MathUtils.lerp(
      this.headPivot.rotation.y,
      this.grooveState.headYaw,
      kPose,
    );

    this.characterGroup.updateMatrixWorld(true);
    this.leftShoulderAnchor.getWorldPosition(_leftShoulderWorld);
    this.rightShoulderAnchor.getWorldPosition(_rightShoulderWorld);

    solveTwoBoneIK(
      _leftShoulderWorld,
      leftWristWorld,
      _leftPole,
      LEFT_UPPER_ARM_LEN,
      LEFT_FOREARM_LEN,
      _leftElbowWorld,
      _leftTargetClamped,
    );
    this.leftElbowCap.position.copy(_leftElbowWorld);
    this.orientSegment(this.leftUpperArm, _leftShoulderWorld, _leftElbowWorld);
    this.orientSegment(this.leftForearm, _leftElbowWorld, _leftTargetClamped);

    solveTwoBoneIK(
      _rightShoulderWorld,
      rightWristWorld,
      _rightPole,
      RIGHT_UPPER_ARM_LEN,
      RIGHT_FOREARM_LEN,
      _rightElbowWorld,
      _rightTargetClamped,
    );
    this.rightElbowCap.position.copy(_rightElbowWorld);
    this.orientSegment(this.rightUpperArm, _rightShoulderWorld, _rightElbowWorld);
    this.orientSegment(this.rightForearm, _rightElbowWorld, _rightTargetClamped);
  }
}

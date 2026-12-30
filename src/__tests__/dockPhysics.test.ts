import { describe, expect, it } from 'vitest';
import {
  computeCapsuleDragPos,
  computeLiquidStretch,
  computePanelRubberBand,
  resolveSheetDetent,
  resolveSnapTab,
  RollingVelocity,
  rubberBand,
  stepDragFollow,
  stepSpring,
} from '../engine/dockPhysics';

describe('Draggable Bottom Dock & Sheet Physics', () => {
  it('grabbing active pill uses relative tracking with zero jump on initial move', () => {
    // Active tab is 1, user grabs off-center inside tab 1 and drags +10px on a 100px slot
    const pos = computeCapsuleDragPos({
      grabbedActive: true,
      startPos: 1,
      dx: 10,
      slotWidth: 100,
      pointerRelX: 185, // off-center grab!
      maxIndex: 2,
    });
    expect(pos).toBeCloseTo(1.1, 4);
  });

  it('applies smooth asymptotic rubber-band damping beyond boundaries', () => {
    const overRight = rubberBand(3.0, 0, 2, 0.2);
    expect(overRight).toBeGreaterThan(2);
    expect(overRight).toBeLessThan(2.2);

    const overLeft = rubberBand(-1.5, 0, 2, 0.2);
    expect(overLeft).toBeLessThan(0);
    expect(overLeft).toBeGreaterThan(-0.2);
  });

  it('tapers liquid stretch near outer capsule edges to prevent clipping', () => {
    const center = computeLiquidStretch(1.0, 10, 2);
    const edge = computeLiquidStretch(0.0, 10, 2);
    expect(center.scaleX).toBeGreaterThan(edge.scaleX);
    expect(edge.scaleX).toBeLessThan(1.05);
  });

  it('clamps velocity against 1ms micro-jitter spikes', () => {
    const v = new RollingVelocity(80, 14);
    v.reset(0, 1000);
    v.push(0.5, 1002); // 2ms spike -> ignored (<6ms)
    expect(v.getVelocity()).toBe(0);

    v.push(1.0, 1050); // 50ms -> 20 slots/sec -> clamped to 14
    expect(v.getVelocity()).toBe(14);
  });

  it('resolves snap tab with velocity projection and converges via spring', () => {
    expect(resolveSnapTab(0.42, 4.0, 2)).toBe(1);
    expect(resolveSnapTab(0.35, 0, 2)).toBe(0);

    let pos = 0.2;
    let vel = 2;
    let settled = false;
    for (let i = 0; i < 120; i++) {
      const next = stepSpring(pos, vel, 1, 1 / 60);
      pos = next.pos;
      vel = next.vel;
      if (next.settled) {
        settled = true;
        break;
      }
    }
    expect(settled).toBe(true);
    expect(pos).toBe(1);
  });

  it('resolves multi-detent bottom sheet positions and fast flicks cleanly', () => {
    expect(resolveSheetDetent(50, -1200, 175, 777)).toBe('full');
    expect(resolveSheetDetent(300, 1200, 175, 777)).toBe('closed');
    expect(resolveSheetDetent(200, 0, 175, 777)).toBe('half');
    expect(resolveSheetDetent(520, 0, 175, 777)).toBe('closed');
  });

  it('inflates droplet lens vertically and horizontally on press while damping outer panel shift', () => {
    const rest = computeLiquidStretch(1.0, 0, 2, 0);
    const pressed = computeLiquidStretch(1.0, 0, 2, 1);
    expect(rest.scaleX).toBe(1);
    expect(rest.scaleY).toBe(1);
    expect(pressed.scaleX).toBeCloseTo(1.18, 4);
    expect(pressed.scaleY).toBeCloseTo(1.3, 4);

    const shiftRight = computePanelRubberBand(150, 300, 4.5);
    const shiftLeft = computePanelRubberBand(-150, 300, 4.5);
    expect(shiftRight).toBeGreaterThan(0);
    expect(shiftRight).toBeLessThanOrEqual(4.5);
    expect(shiftLeft).toBeLessThan(0);
    expect(shiftLeft).toBeGreaterThanOrEqual(-4.5);
  });

  it('slow one-handed pull-up from bottom dock opens reliably even with zero end velocity', () => {
    // closedY=777, peekY=693, user drags up 200px -> offsetY=493, pauses (vel=0), releases
    expect(resolveSheetDetent(493, 0, 175, 777, true)).toBe('half');
    // Tiny accidental 40px pull (offsetY=653) stays closed
    expect(resolveSheetDetent(653, 0, 175, 777, true)).toBe('closed');
  });

  // Regression tests for real-device non-active tab drag & coordinate bugs
  it('non-active tab press glides smoothly under fingertip and locks 1:1', () => {
    // Active tab is 0, user presses left side of Tab 1 (relX=115 on 100px slot -> fingerSlot=0.65)
    const fingerSlot = computeCapsuleDragPos({
      grabbedActive: false,
      startPos: 0,
      dx: 0,
      slotWidth: 100,
      pointerRelX: 115,
      maxIndex: 2,
    });
    expect(fingerSlot).toBeCloseTo(0.65, 4);

    let pos = 0;
    let locked = false;
    let prevPos = pos;
    for (let frame = 0; frame < 20; frame++) {
      const next = stepDragFollow(pos, fingerSlot, 1 / 60, 26);
      expect(next.pos).toBeGreaterThanOrEqual(prevPos);
      expect(next.pos).toBeLessThanOrEqual(fingerSlot);
      pos = next.pos;
      prevPos = pos;
      if (next.locked) {
        locked = true;
        break;
      }
    }
    expect(locked).toBe(true);
    expect(pos).toBeCloseTo(fingerSlot, 5);
  });

  it('dragging LEFT from non-active tab monotonically decreases pos and never moves right', () => {
    // User is on Tab 0, touches Tab 1 left side (startRelX=115), then drags LEFT toward Tab 0
    const startRelX = 115;
    const relXs = [115, 108, 100, 90, 75, 60, 50];
    const positions = relXs.map((relX) =>
      computeCapsuleDragPos({
        grabbedActive: false,
        startPos: 0,
        dx: relX - startRelX, // negative dx!
        slotWidth: 100,
        pointerRelX: relX,
        maxIndex: 2,
      }),
    );

    expect(positions[0]).toBeCloseTo(0.65, 4);
    expect(positions[positions.length - 1]).toBeCloseTo(0, 4);
    for (let i = 1; i < positions.length; i++) {
      expect(positions[i]).toBeLessThan(positions[i - 1]);
    }
  });

  it('dragging RIGHT across original touchdown X (dx: negative -> 0 -> positive) is 100% monotonic and linear', () => {
    // User started on Tab 0, touched Tab 1 left side at startRelX=115, dragged to Tab 0 (relX=50),
    // then dragged RIGHT back across relX=115 (dx=0!) and +28px past it (relX=143) to Tab 1 center (150)
    const startRelX = 115;
    const samples = [50, 75, 100, 110, 115, 120, 143, 150, 200];
    const positions = samples.map((relX) =>
      computeCapsuleDragPos({
        grabbedActive: false,
        startPos: 0,
        dx: relX - startRelX,
        slotWidth: 100,
        pointerRelX: relX,
        maxIndex: 2,
      }),
    );

    // Strictly monotonic — NEVER collapses back toward 0 when dx crosses 0 at relX=115!
    for (let i = 1; i < positions.length; i++) {
      expect(positions[i]).toBeGreaterThan(positions[i - 1]);
    }
    const atOrigin = positions[samples.indexOf(115)];
    const atPlus28 = positions[samples.indexOf(143)];
    expect(atOrigin).toBeCloseTo(0.65, 4);
    // Moving +28px right of touchdown advances by exactly 0.28 slots (never blasting 0% -> 100%)
    expect(atPlus28 - atOrigin).toBeCloseTo(0.28, 4);
    expect(atPlus28).toBeCloseTo(0.93, 4);
  });

  it('small 5px wobble on active Tab 1 moves pos by only 5% and snaps cleanly back to Tab 1', () => {
    const posRight = computeCapsuleDragPos({
      grabbedActive: true,
      startPos: 1,
      dx: 5,
      slotWidth: 100,
      pointerRelX: 155,
      maxIndex: 2,
    });
    const posLeft = computeCapsuleDragPos({
      grabbedActive: true,
      startPos: 1,
      dx: -5,
      slotWidth: 100,
      pointerRelX: 145,
      maxIndex: 2,
    });

    expect(posRight).toBeCloseTo(1.05, 4);
    expect(posLeft).toBeCloseTo(0.95, 4);
    expect(resolveSnapTab(posRight, 0, 2)).toBe(1);
    expect(resolveSnapTab(posLeft, 0, 2)).toBe(1);
  });
});

import { describe, expect, it } from 'vitest';
import { agentDotPx, DEAD_SKIN, dirOf, dressHash, dressIndices, figurePx, stainCount, stainPattern, zombieCloth } from '../src/render/dress';
import { DRESS_CIVILIAN, DRESS_MEDIC, DRESS_POLICE, DRESS_RESERVIST, DRESS_SOLDIER, DRESS_SWAT } from '../src/worker/protocol';

describe('agent size at near zoom', () => {
  it('is a 2.88 px square at the viewer near shot, clamped between 2.5 and 6', () => {
    // scale 2.4 px/m, dpr 1: the near screenshot. 2.4 * 1.2 = 2.88.
    expect(agentDotPx(2.4, 1)).toBeCloseTo(2.88);
    // Near begins just above 1.5 px/m, where the mark is on its floor.
    expect(agentDotPx(1.5, 1)).toBe(2.5);
    // The director comes in at 4 px/m.
    expect(agentDotPx(4, 1)).toBeCloseTo(4.8);
    // Capped at 6 px from scale 5 up.
    expect(agentDotPx(5, 1)).toBe(6);
    expect(agentDotPx(10, 1)).toBe(6);
    expect(agentDotPx(2.4, 2)).toBeCloseTo(5.76);
  });

  it('draws the clothing figure larger than the dot, and still clamped', () => {
    expect(figurePx(2.4, 1)).toBe(12);
    expect(figurePx(10, 1)).toBe(18);
    expect(figurePx(2.4, 1)).toBeGreaterThan(agentDotPx(2.4, 1));
  });
});

describe('clothing from the agent id', () => {
  it('is the same clothes every time, and not one outfit for the whole city', () => {
    expect(dressIndices(42, DRESS_CIVILIAN)).toEqual(dressIndices(42, DRESS_CIVILIAN));
    expect(dressHash(42)).toBe(dressHash(42));
    const shirts = new Set(Array.from({ length: 48 }, (_, i) => dressIndices(i, DRESS_CIVILIAN).shirt));
    const skins = new Set(Array.from({ length: 48 }, (_, i) => dressIndices(i, DRESS_CIVILIAN).skin));
    expect(shirts.size).toBeGreaterThan(4);
    expect(skins.size).toBeGreaterThan(3);
  });

  it('puts a uniform on a role and leaves the skin alone', () => {
    const person = dressIndices(7, DRESS_CIVILIAN);
    for (const role of [DRESS_POLICE, DRESS_SWAT, DRESS_RESERVIST, DRESS_SOLDIER, DRESS_MEDIC]) {
      const uniform = dressIndices(7, role);
      expect(uniform.skin).toBe(person.skin);
      expect(uniform.hair).toBe(person.hair);
      expect(uniform.shirt).not.toBe(person.shirt);
    }
    const police = dressIndices(7, DRESS_POLICE);
    const swat = dressIndices(7, DRESS_SWAT);
    const medic = dressIndices(7, DRESS_MEDIC);
    expect(police.shirt).not.toBe(swat.shirt);
    expect(medic.hat).toBe(0);
    expect(swat.hat).toBe(3);
    // Two officers share a shirt and not a face.
    expect(dressIndices(7, DRESS_POLICE).shirt).toBe(dressIndices(19, DRESS_POLICE).shirt);
    const faces = new Set([3, 7, 11, 19, 23].map((id) => dressIndices(id, DRESS_POLICE).skin));
    expect(faces.size).toBeGreaterThan(1);
  });

  it('dresses a zombie as the person they were, pallid, stained, and still bright', () => {
    const living = dressIndices(42, DRESS_POLICE);
    const dead = zombieCloth(42, DRESS_POLICE, 1);
    const civilian = zombieCloth(42, DRESS_CIVILIAN, 1);
    expect(dressIndices(42, DRESS_POLICE).shirt).toBe(living.shirt);
    expect(dead.shirt).not.toBe(civilian.shirt);
    expect(DEAD_SKIN as readonly string[]).toContain(dead.skin);
    expect((DEAD_SKIN as readonly string[]).includes(zombieCloth(42, DRESS_CIVILIAN, 1).skin)).toBe(true);
    const skins = new Set([1, 2, 3, 4, 5, 9, 12, 18].map((id) => zombieCloth(id, DRESS_CIVILIAN, 1).skin));
    expect(skins.size).toBeGreaterThan(1);
    const [r, g, b] = dead.shirt.match(/\d+/g)!.map(Number);
    const lum = (r! + g! + b!) / 3;
    expect(lum).toBeGreaterThan(150);
    expect(b!).toBeGreaterThan(r!);
    for (const id of [1, 7, 19, 40]) {
      const n = stainCount(stainPattern(id));
      expect(n === 1 || n === 2).toBe(true);
      expect(zombieCloth(id, DRESS_CIVILIAN, 1).stain).toBe(stainPattern(id));
    }
    expect(zombieCloth(42, DRESS_CIVILIAN, 2).shirt).not.toBe(dead.shirt);
  });

  it('buckets a heading into eight directions, wrapping the circle', () => {
    expect(dirOf(0)).toBe(0);
    expect(dirOf(Math.PI / 2)).toBe(2);
    expect(dirOf(Math.PI)).toBe(4);
    expect(dirOf(-Math.PI / 2)).toBe(6);
    expect(dirOf(Math.PI * 2)).toBe(0);
  });
});

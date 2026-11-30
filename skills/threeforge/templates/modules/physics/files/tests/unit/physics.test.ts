import { beforeAll, describe, expect, test } from 'vitest';
import { type BodyTransform, initPhysics, Simulation } from '../../src/physics/simulation';

const STEP = 1 / 60;

function run(steps: number): BodyTransform[] {
  const simulation = new Simulation(STEP);
  const out: BodyTransform[] = [];

  simulation.addGround(20);
  simulation.addBox(0, 3, 0, 0.5);
  simulation.addBox(0.2, 5, 0.1, 0.5);

  for (let i = 0; i < steps; i++) simulation.step();

  for (let i = 0; i < simulation.bodyCount; i++) out.push(simulation.readTransform(i, { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 }));
  simulation.dispose();

  return out;
}

describe('Simulation', () => {
  beforeAll(async () => {
    await initPhysics();
  });

  test('a dropped box comes to rest on the ground', () => {
    const [first] = run(240);

    expect(first.y).toBeGreaterThan(0.4);
    expect(first.y).toBeLessThan(0.6);
  });

  test('boxes stack instead of passing through each other', () => {
    const [, second] = run(360);

    expect(second.y).toBeGreaterThan(1.2);
  });

  test('is deterministic: the same inputs give the same transforms', () => {
    expect(run(120)).toEqual(run(120));
  });
});

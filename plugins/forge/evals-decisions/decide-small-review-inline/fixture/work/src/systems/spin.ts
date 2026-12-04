import * as THREE from 'three/webgpu';
import type { System } from '../core/systems';

/** Spins the hero a little every frame. */
export const spinSystem: System = {
  name: 'spin',
  update(app, dt) {
    const axis = new THREE.Vector3(0, 1, 0);

    app.hero.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(axis, dt * 0.5));
  }
};

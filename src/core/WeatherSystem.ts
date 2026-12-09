import * as THREE from 'three';
import type { WeatherType } from '../types/game';

/**
 * Procedural weather dressing. Heavy rain is a recycled pool of 800 world-space
 * line streaks that follows the car, so it remains dense without any texture.
 */
export class WeatherSystem {
  readonly object: THREE.LineSegments;

  private readonly positions: Float32Array;
  private readonly drops: {
    x: number;
    y: number;
    z: number;
    speed: number;
    length: number;
    wind: number;
  }[] = [];
  private active = false;
  private time = 0;

  constructor() {
    const count = 800;
    this.positions = new Float32Array(count * 6);
    for (let i = 0; i < count; i++) {
      this.drops.push({
        x: (Math.random() - 0.5) * 90,
        y: Math.random() * 34,
        z: (Math.random() - 0.5) * 90,
        speed: 24 + Math.random() * 22,
        length: 0.5 + Math.random() * 1.3,
        wind: -2 + Math.random() * 4,
      });
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.object = new THREE.LineSegments(
      geometry,
      new THREE.LineBasicMaterial({
        color: '#bfe9ff',
        transparent: true,
        opacity: 0.46,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.object.frustumCulled = false;
    this.object.renderOrder = 5;
    this.object.visible = false;
  }

  get rainActive(): boolean {
    return this.active;
  }

  setWeather(weather: WeatherType): void {
    this.active = weather === 'HEAVY_RAIN';
    this.object.visible = this.active;
    if (this.active) this.time = 0;
  }

  update(dt: number, center: THREE.Vector3, sheltered = false): void {
    if (!this.active) return;
    // Rain streaks under a roof read as clipping through the ceiling. Freeze
    // and hide the local shower immediately while the car is sheltered.
    this.object.visible = !sheltered;
    if (sheltered) return;
    this.time += dt;
    for (let i = 0; i < this.drops.length; i++) {
      const drop = this.drops[i]!;
      drop.y -= drop.speed * dt;
      drop.x += drop.wind * dt;
      if (drop.y < -2) {
        drop.y += 35;
        drop.x = (Math.random() - 0.5) * 90;
        drop.z = (Math.random() - 0.5) * 90;
        drop.speed = 24 + Math.random() * 22;
      }
      if (drop.x < -45) drop.x += 90;
      if (drop.x > 45) drop.x -= 90;
      const index = i * 6;
      const x = center.x + drop.x;
      const y = center.y + drop.y;
      const z = center.z + drop.z;
      this.positions[index] = x;
      this.positions[index + 1] = y;
      this.positions[index + 2] = z;
      this.positions[index + 3] = x + 0.12;
      this.positions[index + 4] = y + drop.length;
      this.positions[index + 5] = z + 0.04;
    }
    const attribute = this.object.geometry.getAttribute('position') as THREE.BufferAttribute;
    attribute.needsUpdate = true;
  }

  dispose(): void {
    this.object.geometry.dispose();
    (this.object.material as THREE.Material).dispose();
    this.object.removeFromParent();
  }
}

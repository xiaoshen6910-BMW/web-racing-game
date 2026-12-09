import type { DriveInput } from '../types/game';

type TouchControl = 'left' | 'right' | 'throttle' | 'drift' | 'nitro' | 'brake' | 'reset';

/**
 * Normalises keyboard + touch input into a single DriveInput snapshot.
 * Touch players have a dedicated throttle pedal; optional auto-throttle is
 * available from the in-race mobile toolbar and is always off by default.
 */
export class InputManager {
  readonly isTouchDevice: boolean;

  private readonly keys = new Set<string>();
  private readonly pressedControls = new Set<TouchControl>();
  private resetQueued = false;
  private interacted = false;
  private autoThrottle = false;

  onFirstInteraction?: () => void;

  constructor(root: HTMLElement = document.body) {
    this.isTouchDevice =
      typeof window !== 'undefined' &&
      (window.matchMedia('(pointer: coarse)').matches ||
        'ontouchstart' in window ||
        window.innerWidth < 820);

    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    this.bindTouchControls(root);
  }

  private handleKeyDown = (event: KeyboardEvent): void => {
    if (
      event.code === 'ArrowUp' ||
      event.code === 'ArrowDown' ||
      event.code === 'ArrowLeft' ||
      event.code === 'ArrowRight' ||
      event.code === 'Space' ||
      event.code === 'Slash'
    ) {
      event.preventDefault();
    }
    if (!this.keys.has(event.code) && event.code === 'KeyR') {
      this.resetQueued = true;
    }
    this.keys.add(event.code);
    this.registerInteraction();
  };

  private handleKeyUp = (event: KeyboardEvent): void => {
    this.keys.delete(event.code);
  };

  private handleBlur = (): void => {
    this.keys.clear();
    this.pressedControls.clear();
    document.querySelectorAll('[data-control].active').forEach((el) => el.classList.remove('active'));
  };

  private bindTouchControls(root: HTMLElement): void {
    const buttons = root.querySelectorAll<HTMLElement>('[data-control]');
    buttons.forEach((button) => {
      const control = button.dataset.control as TouchControl | undefined;
      if (!control) return;

      const press = (event: PointerEvent): void => {
        event.preventDefault();
        button.classList.add('active');
        this.setTouchControl(control, true);
        this.registerInteraction();
        try {
          button.setPointerCapture(event.pointerId);
        } catch {
          /* pointer capture can fail on older browsers */
        }
      };
      const release = (event: PointerEvent): void => {
        event.preventDefault();
        button.classList.remove('active');
        this.setTouchControl(control, false);
      };
      button.addEventListener('pointerdown', press);
      button.addEventListener('pointerup', release);
      button.addEventListener('pointercancel', release);
      button.addEventListener('lostpointercapture', release);
      button.addEventListener('contextmenu', (event) => event.preventDefault());
    });
  }

  private setTouchControl(control: TouchControl, pressed: boolean): void {
    if (pressed) {
      this.pressedControls.add(control);
      if (control === 'reset') this.resetQueued = true;
    } else {
      this.pressedControls.delete(control);
    }
  }

  private registerInteraction(): void {
    if (!this.interacted) {
      this.interacted = true;
      this.onFirstInteraction?.();
    }
  }

  get steering(): number {
    // VehiclePhysics uses the internal convention that positive steer yaws the
    // car toward its left. Physical A / ← / the left touch button therefore
    // produce +1 here; D / → / right produce -1.
    let steer = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) steer += 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) steer -= 1;
    if (this.pressedControls.has('left')) steer += 1;
    if (this.pressedControls.has('right')) steer -= 1;
    return Math.max(-1, Math.min(1, steer));
  }

  /** Isolated controls for local split-screen. */
  getDriveInputFor(player: 1 | 2, separated = true): DriveInput {
    if (!separated) return this.driveInput;
    if (player === 1) {
      let throttle = 0;
      if (this.keys.has('KeyW')) throttle += 1;
      if (this.keys.has('KeyS')) throttle -= 1;
      let steer = 0;
      if (this.keys.has('KeyA')) steer += 1;
      if (this.keys.has('KeyD')) steer -= 1;
      if (this.pressedControls.has('throttle')) throttle += 1;
      if (this.pressedControls.has('brake')) throttle = -1;
      if (this.autoThrottle && throttle === 0 && !this.pressedControls.has('brake')) {
        throttle = 1;
      }
      if (this.pressedControls.has('left')) steer += 1;
      if (this.pressedControls.has('right')) steer -= 1;
      return {
        throttle: Math.max(-1, Math.min(1, throttle)),
        steer: Math.max(-1, Math.min(1, steer)),
        drift: this.keys.has('Space') || this.pressedControls.has('drift'),
        nitro: this.keys.has('ShiftLeft') || this.pressedControls.has('nitro'),
      };
    }
    let throttle = 0;
    if (this.keys.has('ArrowUp')) throttle += 1;
    if (this.keys.has('ArrowDown')) throttle -= 1;
    let steer = 0;
    if (this.keys.has('ArrowLeft')) steer += 1;
    if (this.keys.has('ArrowRight')) steer -= 1;
    return {
      throttle: Math.max(-1, Math.min(1, throttle)),
      steer: Math.max(-1, Math.min(1, steer)),
      drift: this.keys.has('Enter') || this.keys.has('Slash'),
      nitro: this.keys.has('ShiftRight'),
    };
  }

  get driveInput(): DriveInput {
    let throttle = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) throttle += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) throttle -= 1;
    if (this.pressedControls.has('throttle')) throttle += 1;
    if (this.pressedControls.has('brake')) throttle = -1;
    if (this.autoThrottle && throttle === 0 && !this.pressedControls.has('brake')) {
      throttle = 1;
    }
    return {
      throttle: Math.max(-1, Math.min(1, throttle)),
      steer: this.steering,
      drift: this.keys.has('Space') || this.pressedControls.has('drift'),
      nitro:
        this.keys.has('ShiftLeft') ||
        this.keys.has('ShiftRight') ||
        this.pressedControls.has('nitro'),
    };
  }

  get autoThrottleEnabled(): boolean {
    return this.autoThrottle;
  }

  toggleAutoThrottle(): boolean {
    this.autoThrottle = !this.autoThrottle;
    return this.autoThrottle;
  }

  get isNitroHeld(): boolean {
    return (
      this.keys.has('ShiftLeft') ||
      this.keys.has('ShiftRight') ||
      this.pressedControls.has('nitro')
    );
  }

  consumeReset(): boolean {
    if (!this.resetQueued) return false;
    this.resetQueued = false;
    return true;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
  }
}

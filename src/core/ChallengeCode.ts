import type { BestLapRecord, GhostFrame } from '../types/game';

interface PackedChallenge {
  v: 1;
  track: string;
  time: number;
  frames: number[][];
}

const PREFIX = 'NV2-';

export interface DecodedChallenge {
  trackId: string;
  record: BestLapRecord & { label?: string };
}

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(encoded: string): string {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/**
 * Compact, server-free ghost sharing.
 * Times are delta-encoded, positions are quantised to centimetres and headings
 * to milliradians. A typical one-minute lap stays around 30–50 KB of text.
 */
export function encodeChallenge(
  trackId: string,
  record: BestLapRecord,
  label?: string,
): string {
  let previousTime = 0;
  const frames = record.ghostFrames.map((frame) => {
    const delta = Math.max(0, Math.round(frame.time - previousTime));
    previousTime = frame.time;
    const packed = [
      delta,
      Math.round(frame.x * 100),
      Math.round(frame.y * 100),
      Math.round(frame.z * 100),
      Math.round(frame.heading * 1000),
    ];
    if (label) packed.push(0);
    return packed;
  });
  const packed: PackedChallenge = {
    v: 1,
    track: trackId,
    time: Math.round(record.timeMs),
    frames,
  };
  const payload = JSON.stringify(packed);
  const suffix = label ? `|${encodeURIComponent(label)}` : '';
  return PREFIX + toBase64(payload) + suffix;
}

export function decodeChallenge(code: string): DecodedChallenge | null {
  try {
    let trimmed = code.trim();
    let label: string | undefined;
    if (!trimmed.startsWith(PREFIX)) return null;
    trimmed = trimmed.slice(PREFIX.length);
    const separator = trimmed.indexOf('|');
    if (separator >= 0) {
      label = decodeURIComponent(trimmed.slice(separator + 1)).slice(0, 40);
      trimmed = trimmed.slice(0, separator);
    }
    const packed = JSON.parse(fromBase64(trimmed)) as PackedChallenge;
    if (
      !packed ||
      packed.v !== 1 ||
      typeof packed.track !== 'string' ||
      !Array.isArray(packed.frames) ||
      packed.frames.length < 2 ||
      packed.frames.length > 8000 ||
      !Number.isFinite(packed.time)
    ) {
      return null;
    }
    const frames: GhostFrame[] = [];
    let time = 0;
    for (const raw of packed.frames) {
      if (!Array.isArray(raw) || raw.length < 5) return null;
      const [delta, x, y, z, heading] = raw;
      if (
        !Number.isFinite(delta) ||
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(z) ||
        !Number.isFinite(heading)
      ) {
        return null;
      }
      time += Math.max(0, Math.round(delta));
      frames.push({
        time,
        x: x / 100,
        y: y / 100,
        z: z / 100,
        heading: heading / 1000,
      });
    }
    if (frames.length < 2) return null;
    return {
      trackId: packed.track,
      record: {
        timeMs: Math.round(packed.time),
        ghostFrames: frames,
        label,
      },
    };
  } catch {
    return null;
  }
}

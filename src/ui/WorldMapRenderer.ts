import type { TrackConfig, TrackContinent } from '../types/game';
import {
  TRACK_MAP_OFFSETS,
  WORLD_ISLAND_LABELS,
  WORLD_LAND_MASSES,
  WORLD_MAP_LABELS,
  WORLD_WATER_BODIES,
} from './worldMapData';

interface ProjectedPoint {
  x: number;
  y: number;
}

interface MapProjection {
  left: number;
  top: number;
  width: number;
  height: number;
  scale: number;
  project: (lng: number, lat: number) => ProjectedPoint;
}

interface MapNode {
  track: TrackConfig;
  trueX: number;
  trueY: number;
  x: number;
  y: number;
  color: string;
}

interface ProfileSample {
  x: number;
  z: number;
  time: number;
}

interface FlightArc {
  from: MapNode;
  to: MapNode;
  color: string;
  destinationColor: string;
}

const CONTINENT_COLORS: Record<TrackContinent, string> = {
  EUROPE: '#63efff',
  ASIA: '#ffd36a',
  NORTH_AMERICA: '#ff6aa2',
  SOUTH_AMERICA: '#9bff6a',
  OCEANIA: '#c98bff',
  AFRICA: '#ff9b4d',
  ANTARCTICA: '#c8fbff',
};

const MAP_FONT = '"SFMono-Regular", "JetBrains Mono", "IBM Plex Mono", ui-monospace, monospace';
const MAP_DPR = (): number => Math.min(2, window.devicePixelRatio || 1);

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function smoothClosedPath(points: readonly ProjectedPoint[]): Path2D {
  const path = new Path2D();
  if (points.length < 3) return path;
  const n = points.length;
  const mid = (a: ProjectedPoint, b: ProjectedPoint): ProjectedPoint => ({
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
  });
  const start = mid(points[0]!, points[1]!);
  path.moveTo(start.x, start.y);
  for (let i = 1; i <= n; i++) {
    const current = points[i % n]!;
    const next = points[(i + 1) % n]!;
    const end = mid(current, next);
    path.quadraticCurveTo(current.x, current.y, end.x, end.y);
  }
  path.closePath();
  return path;
}

function panelPath(
  x: number,
  y: number,
  width: number,
  height: number,
  cut = 6,
): Path2D {
  const path = new Path2D();
  path.moveTo(x + cut, y);
  path.lineTo(x + width, y);
  path.lineTo(x + width, y + height - cut);
  path.lineTo(x + width - cut, y + height);
  path.lineTo(x, y + height);
  path.lineTo(x, y + cut);
  path.closePath();
  return path;
}

function quadraticPoint(
  start: ProjectedPoint,
  control: ProjectedPoint,
  end: ProjectedPoint,
  t: number,
): ProjectedPoint {
  const inv = 1 - t;
  return {
    x: inv * inv * start.x + 2 * inv * t * control.x + t * t * end.x,
    y: inv * inv * start.y + 2 * inv * t * control.y + t * t * end.y,
  };
}

function longitudeLabel(lng: number): string {
  if (Math.abs(lng) >= 179.9) return '180°';
  if (Math.abs(lng) < 0.1) return '0°';
  return `${Math.abs(lng)}°${lng < 0 ? 'W' : 'E'}`;
}

function latitudeLabel(lat: number): string {
  if (Math.abs(lat) < 0.1) return '0°';
  return `${Math.abs(lat)}°${lat < 0 ? 'S' : 'N'}`;
}

/**
 * Command-centre style holographic world map and animated circuit projector.
 * The static ocean/grid/coast layer is cached, while radar sweeps, flight
 * arcs, sonar rings, drone labels and the profile car run on a single RAF.
 */
export class WorldMapRenderer {
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly profileCtx: CanvasRenderingContext2D | null;
  private readonly baseCanvas = document.createElement('canvas');
  private readonly baseCtx: CanvasRenderingContext2D | null;
  private readonly outlineProvider: (track: TrackConfig) => readonly { x: number; z: number }[];
  private pattern: CanvasPattern | null = null;

  private width = 0;
  private height = 0;
  private dpr = 1;
  private projection: MapProjection | null = null;
  private nodes: MapNode[] = [];
  private nodeById = new Map<string, MapNode>();
  private flightArcs: FlightArc[] = [];
  private selectedTrackId: string | null = null;
  private hoveredTrackId: string | null = null;
  private filter: 'ALL' | TrackContinent = 'ALL';
  private profileTrack: TrackConfig | null = null;
  private profileSamples: ProfileSample[] = [];
  private profileTotalTime = 0;
  private profileStartedAt = 0;
  private staticKey = '';
  private running = false;
  private rafId = 0;
  private lastPaintAt = 0;
  private profileWidth = 0;
  private profileHeight = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly profileCanvas: HTMLCanvasElement,
    private readonly tracks: readonly TrackConfig[],
    outlineProvider: (track: TrackConfig) => readonly { x: number; z: number }[],
  ) {
    this.ctx = canvas.getContext('2d');
    this.profileCtx = profileCanvas.getContext('2d');
    this.baseCtx = this.baseCanvas.getContext('2d');
    this.outlineProvider = outlineProvider;
    this.canvas.setAttribute('aria-label', '七大洲全息世界赛道地图');
  }

  setFilter(filter: 'ALL' | TrackContinent): void {
    if (this.filter === filter) return;
    this.filter = filter;
    this.rebuildFlightArcs();
  }

  setSelectedTrack(trackId: string): void {
    if (this.selectedTrackId === trackId) return;
    this.selectedTrackId = trackId;
    this.rebuildFlightArcs();
  }

  setHoveredTrack(trackId: string | null): void {
    this.hoveredTrackId = trackId;
    this.canvas.style.cursor = trackId ? 'pointer' : 'crosshair';
  }

  setProfileTrack(track: TrackConfig): void {
    this.profileTrack = track;
    this.profileSamples = this.buildProfileSamples(track);
    this.profileTotalTime = this.profileSamples.length
      ? this.profileSamples[this.profileSamples.length - 1]!.time
      : 1;
    this.profileStartedAt = performance.now();
  }

  hitTest(x: number, y: number): TrackConfig | null {
    if (!this.nodes.length) this.ensureMap();
    let best: MapNode | null = null;
    let bestDistance = 17;
    for (const node of this.nodes) {
      if (!this.isNodeVisible(node)) continue;
      const distance = Math.hypot(node.x - x, node.y - y);
      if (distance < bestDistance) {
        best = node;
        bestDistance = distance;
      }
    }
    return best?.track ?? null;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.ensureMap();
    if (this.width > 0 && this.height > 0) {
      const now = performance.now();
      this.lastPaintAt = now;
      this.drawMap(now);
      this.drawProfile(now);
    }
    this.rafId = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    this.rafId = 0;
  }

  private readonly tick = (now: number): void => {
    if (!this.running) return;
    // 30 fps is plenty for the slow radar/orbit motion and keeps the menu
    // responsive while the command map is open on lower-powered machines.
    if (now - this.lastPaintAt >= 32) {
      this.lastPaintAt = now;
      this.ensureMap();
      if (this.width > 0 && this.height > 0) {
        this.drawMap(now);
        this.drawProfile(now);
      }
    }
    this.rafId = requestAnimationFrame(this.tick);
  };

  private ensureMap(): void {
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.max(0, Math.floor(rect.width));
    const height = Math.max(0, Math.floor(rect.height));
    if (width < 20 || height < 20) return;
    const dpr = MAP_DPR();
    const key = `${width}:${height}:${dpr}`;
    if (key === this.staticKey) return;
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.staticKey = key;
    this.canvas.width = Math.floor(width * dpr);
    this.canvas.height = Math.floor(height * dpr);
    this.baseCanvas.width = Math.floor(width * dpr);
    this.baseCanvas.height = Math.floor(height * dpr);
    this.projection = this.createProjection(width, height);
    this.rebuildNodes();
    this.rebuildFlightArcs();
    this.renderStaticLayer();
  }

  private createProjection(width: number, height: number): MapProjection {
    const padX = clamp(width * 0.07, 30, 52);
    const padY = clamp(height * 0.13, 38, 64);
    const availableWidth = width - padX * 2;
    const availableHeight = height - padY * 2;
    const scale = Math.max(
      0.1,
      Math.min(availableWidth / 360, availableHeight / 180),
    );
    const mapWidth = scale * 360;
    const mapHeight = scale * 180;
    const left = (width - mapWidth) / 2;
    const top = (height - mapHeight) / 2;
    return {
      left,
      top,
      width: mapWidth,
      height: mapHeight,
      scale,
      project: (lng: number, lat: number) => ({
        x: left + (lng + 180) * scale,
        y: top + (90 - lat) * scale,
      }),
    };
  }

  private rebuildNodes(): void {
    if (!this.projection) return;
    const projection = this.projection;
    this.nodes = [];
    this.nodeById.clear();
    for (const track of this.tracks) {
      if (!track.location) continue;
      const truePoint = projection.project(track.location.lng, track.location.lat);
      const offset = TRACK_MAP_OFFSETS[track.id] ?? [0, 0];
      const node: MapNode = {
        track,
        trueX: truePoint.x,
        trueY: truePoint.y,
        x: clamp(
          truePoint.x + offset[0],
          projection.left + 10,
          projection.left + projection.width - 10,
        ),
        y: clamp(
          truePoint.y + offset[1],
          projection.top + 14,
          projection.top + projection.height - 14,
        ),
        color: CONTINENT_COLORS[track.continent ?? 'EUROPE'],
      };
      this.nodes.push(node);
      this.nodeById.set(track.id, node);
    }
  }

  private rebuildFlightArcs(): void {
    this.flightArcs = [];
    if (!this.selectedTrackId) return;
    const selected = this.nodeById.get(this.selectedTrackId);
    if (!selected) return;
    const selectedContinent = selected.track.continent;
    const destinations = new Map<TrackContinent, MapNode>();
    for (const node of this.nodes) {
      const continent = node.track.continent;
      if (!continent || continent === selectedContinent) continue;
      if (!destinations.has(continent)) destinations.set(continent, node);
    }
    for (const [continent, node] of destinations) {
      this.flightArcs.push({
        from: selected,
        to: node,
        color: selected.color,
        destinationColor: CONTINENT_COLORS[continent],
      });
    }
  }

  private isNodeVisible(node: MapNode): boolean {
    return this.filter === 'ALL' || node.track.continent === this.filter;
  }

  private buildDotPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
    if (this.pattern) return this.pattern;
    const tile = document.createElement('canvas');
    tile.width = 7;
    tile.height = 7;
    const tileCtx = tile.getContext('2d');
    if (!tileCtx) return null;
    const glow = tileCtx.createRadialGradient(3.5, 3.5, 0, 3.5, 3.5, 2.1);
    glow.addColorStop(0, 'rgba(215, 255, 255, 0.95)');
    glow.addColorStop(0.28, 'rgba(68, 244, 255, 0.88)');
    glow.addColorStop(1, 'rgba(35, 184, 218, 0)');
    tileCtx.fillStyle = glow;
    tileCtx.fillRect(0, 0, 7, 7);
    tileCtx.fillStyle = 'rgba(201, 255, 255, 0.78)';
    tileCtx.beginPath();
    tileCtx.arc(3.5, 3.5, 0.9, 0, Math.PI * 2);
    tileCtx.fill();
    this.pattern = ctx.createPattern(tile, 'repeat');
    return this.pattern;
  }

  private renderStaticLayer(): void {
    const ctx = this.baseCtx;
    const projection = this.projection;
    if (!ctx || !projection) return;
    const { width, height } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    this.paintOcean(ctx);
    this.paintGrid(ctx, projection);
    this.paintLand(ctx, projection);
    this.paintLabels(ctx, projection);
    this.paintRulers(ctx, projection);
    this.paintCrtTexture(ctx);
  }

  private paintOcean(ctx: CanvasRenderingContext2D): void {
    const { width, height } = this;
    const ocean = ctx.createLinearGradient(0, 0, 0, height);
    ocean.addColorStop(0, '#020812');
    ocean.addColorStop(0.48, '#04111d');
    ocean.addColorStop(1, '#030812');
    ctx.fillStyle = ocean;
    ctx.fillRect(0, 0, width, height);

    const aurora = ctx.createRadialGradient(
      width * 0.36,
      height * 0.24,
      0,
      width * 0.36,
      height * 0.24,
      width * 0.7,
    );
    aurora.addColorStop(0, 'rgba(0, 181, 213, 0.16)');
    aurora.addColorStop(0.45, 'rgba(0, 98, 133, 0.055)');
    aurora.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = aurora;
    ctx.fillRect(0, 0, width, height);

    const rose = ctx.createRadialGradient(
      width * 0.8,
      height * 0.68,
      0,
      width * 0.8,
      height * 0.68,
      width * 0.42,
    );
    rose.addColorStop(0, 'rgba(255, 42, 133, 0.075)');
    rose.addColorStop(1, 'rgba(255, 42, 133, 0)');
    ctx.fillStyle = rose;
    ctx.fillRect(0, 0, width, height);

    let seed = 90217;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let i = 0; i < 150; i++) {
      const x = rand() * width;
      const y = rand() * height;
      const radius = 0.25 + rand() * 0.9;
      ctx.fillStyle = `rgba(130, 238, 255, ${0.04 + rand() * 0.2})`;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private paintGrid(ctx: CanvasRenderingContext2D, projection: MapProjection): void {
    const { left, top, width, height } = projection;
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, width, height);
    ctx.clip();

    for (let lng = -180; lng <= 180; lng += 10) {
      const x = projection.project(lng, 0).x;
      const major = lng % 60 === 0;
      const medium = lng % 30 === 0;
      ctx.strokeStyle = major
        ? 'rgba(73, 225, 245, 0.22)'
        : medium
          ? 'rgba(57, 190, 216, 0.12)'
          : 'rgba(36, 152, 181, 0.045)';
      ctx.lineWidth = major ? 0.9 : 0.65;
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, top + height);
      ctx.stroke();
    }
    for (let lat = -90; lat <= 90; lat += 10) {
      const y = projection.project(0, lat).y;
      const major = lat % 30 === 0;
      ctx.strokeStyle = major
        ? 'rgba(73, 225, 245, 0.18)'
        : 'rgba(36, 152, 181, 0.045)';
      ctx.lineWidth = major ? 0.85 : 0.55;
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(left + width, y);
      ctx.stroke();
    }

    const equator = projection.project(0, 0).y;
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 211, 106, 0.24)';
    ctx.lineWidth = 0.8;
    ctx.setLineDash([7, 7]);
    ctx.beginPath();
    ctx.moveTo(left, equator);
    ctx.lineTo(left + width, equator);
    ctx.stroke();
    ctx.restore();

    const prime = projection.project(0, 0).x;
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 211, 106, 0.14)';
    ctx.lineWidth = 0.7;
    ctx.setLineDash([4, 9]);
    ctx.beginPath();
    ctx.moveTo(prime, top);
    ctx.lineTo(prime, top + height);
    ctx.stroke();
    ctx.restore();
    ctx.restore();
  }

  private paintLand(ctx: CanvasRenderingContext2D, projection: MapProjection): void {
    const pattern = this.buildDotPattern(ctx);
    const landFill = ctx.createLinearGradient(0, projection.top, 0, projection.top + projection.height);
    landFill.addColorStop(0, 'rgba(4, 42, 57, 0.84)');
    landFill.addColorStop(0.6, 'rgba(4, 33, 48, 0.78)');
    landFill.addColorStop(1, 'rgba(3, 24, 38, 0.82)');

    const paths = WORLD_LAND_MASSES.map((land) => ({
      land,
      path: smoothClosedPath(
        land.points.map(([lng, lat]) => projection.project(lng, lat)),
      ),
    }));

    for (const { path } of paths) {
      ctx.fillStyle = landFill;
      ctx.fill(path);
      if (pattern) {
        ctx.save();
        ctx.globalAlpha = 0.94;
        ctx.fillStyle = pattern;
        ctx.fill(path);
        ctx.restore();
      }
    }

    ctx.save();
    for (const { path } of paths) {
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.globalCompositeOperation = 'lighter';
      ctx.shadowColor = 'rgba(0, 238, 255, 0.8)';
      ctx.shadowBlur = 24;
      ctx.strokeStyle = 'rgba(0, 218, 255, 0.13)';
      ctx.lineWidth = 5.2;
      ctx.stroke(path);
      ctx.shadowBlur = 12;
      ctx.strokeStyle = 'rgba(56, 239, 255, 0.4)';
      ctx.lineWidth = 2.1;
      ctx.stroke(path);
      ctx.shadowBlur = 2;
      ctx.strokeStyle = 'rgba(198, 255, 255, 0.92)';
      ctx.lineWidth = 0.8;
      ctx.stroke(path);
      ctx.restore();
    }
    ctx.restore();

    for (const water of WORLD_WATER_BODIES) {
      const path = smoothClosedPath(
        water.map(([lng, lat]) => projection.project(lng, lat)),
      );
      ctx.fillStyle = 'rgba(2, 12, 22, 0.74)';
      ctx.fill(path);
      ctx.strokeStyle = 'rgba(55, 207, 225, 0.28)';
      ctx.lineWidth = 0.8;
      ctx.stroke(path);
    }
  }

  private paintLabels(ctx: CanvasRenderingContext2D, projection: MapProjection): void {
    ctx.save();
    ctx.font = `500 13px ${MAP_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const label of WORLD_MAP_LABELS) {
      const p = projection.project(label.lng, label.lat);
      ctx.fillStyle = 'rgba(91, 218, 232, 0.28)';
      ctx.fillText(label.text, p.x, p.y);
      ctx.fillStyle = 'rgba(132, 246, 255, 0.08)';
      ctx.fillText(label.text, p.x, p.y + 0.7);
    }
    ctx.font = `500 13px ${MAP_FONT}`;
    ctx.textAlign = 'center';
    for (const label of WORLD_ISLAND_LABELS) {
      const p = projection.project(label.lng, label.lat);
      const labelWidth = ctx.measureText(label.text).width;
      const x = clamp(
        p.x,
        projection.left + labelWidth / 2 + 5,
        projection.left + projection.width - labelWidth / 2 - 5,
      );
      ctx.fillStyle = 'rgba(146, 242, 250, 0.23)';
      ctx.fillText(label.text, x, p.y);
    }
    ctx.restore();
  }

  private paintRulers(ctx: CanvasRenderingContext2D, projection: MapProjection): void {
    const { left, top, width, height } = projection;
    ctx.save();
    ctx.strokeStyle = 'rgba(69, 213, 235, 0.38)';
    ctx.lineWidth = 0.8;
    ctx.strokeRect(left, top, width, height);

    ctx.lineWidth = 1.3;
    for (let lng = -180; lng <= 180; lng += 10) {
      const x = projection.project(lng, 0).x;
      const major = lng % 60 === 0;
      ctx.strokeStyle = major
        ? 'rgba(116, 244, 255, 0.65)'
        : 'rgba(58, 194, 218, 0.25)';
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, top + (major ? 8 : 4));
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x, top + height);
      ctx.lineTo(x, top + height - (major ? 8 : 4));
      ctx.stroke();
    }
    for (let lat = -60; lat <= 60; lat += 30) {
      const y = projection.project(0, lat).y;
      ctx.strokeStyle = 'rgba(58, 194, 218, 0.35)';
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(left + 7, y);
      ctx.stroke();
    }

    ctx.font = `500 13px ${MAP_FONT}`;
    ctx.fillStyle = 'rgba(105, 229, 243, 0.52)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    for (let lng = -180; lng <= 180; lng += 60) {
      const x = projection.project(lng, 0).x;
      const label = longitudeLabel(lng);
      ctx.fillText(label, clamp(x, left + 18, left + width - 18), top - 7);
    }

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (let lat = -60; lat <= 60; lat += 30) {
      const y = projection.project(0, lat).y;
      ctx.fillStyle = 'rgba(105, 229, 243, 0.4)';
      ctx.fillText(latitudeLabel(lat), left + 5, y - 8);
    }

    const corner = 14;
    ctx.strokeStyle = 'rgba(140, 252, 255, 0.82)';
    ctx.lineWidth = 1.2;
    const corners: ReadonlyArray<readonly [number, number, number, number]> = [
      [left, top, 1, 1],
      [left + width, top, -1, 1],
      [left, top + height, 1, -1],
      [left + width, top + height, -1, -1],
    ];
    for (const [x, y, sx, sy] of corners) {
      ctx.beginPath();
      ctx.moveTo(x + sx * corner, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y + sy * corner);
      ctx.stroke();
    }

    ctx.font = `600 13px ${MAP_FONT}`;
    ctx.fillStyle = 'rgba(88, 235, 250, 0.5)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('GLOBAL CIRCUIT NETWORK // HOLO-MAP', 16, 17);
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(255, 211, 106, 0.56)';
    ctx.fillText(`${this.tracks.length.toString().padStart(2, '0')} NODES // ONLINE`, width - 16, 17);
    ctx.restore();
  }

  private paintCrtTexture(ctx: CanvasRenderingContext2D): void {
    const { width, height } = this;
    ctx.save();
    for (let y = 0; y < height; y += 3) {
      ctx.fillStyle = y % 6 === 0
        ? 'rgba(137, 247, 255, 0.026)'
        : 'rgba(0, 0, 0, 0.035)';
      ctx.fillRect(0, y, width, 1);
    }
    const vignette = ctx.createRadialGradient(
      width / 2,
      height / 2,
      Math.min(width, height) * 0.18,
      width / 2,
      height / 2,
      Math.max(width, height) * 0.72,
    );
    vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vignette.addColorStop(1, 'rgba(0, 0, 0, 0.48)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  private drawMap(now: number): void {
    const ctx = this.ctx;
    const projection = this.projection;
    if (!ctx || !projection) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.drawImage(this.baseCanvas, 0, 0, this.width, this.height);

    const time = now * 0.001;
    this.drawScanBeam(ctx, projection, time);
    this.drawRadarSweep(ctx, projection, time);
    this.drawFlightArcs(ctx, time);
    this.drawNodes(ctx, time);
    this.drawMovingScanline(ctx, projection, now);
  }

  private drawScanBeam(
    ctx: CanvasRenderingContext2D,
    projection: MapProjection,
    time: number,
  ): void {
    const scanY = projection.top + ((time * 25) % projection.height);
    const beam = ctx.createLinearGradient(0, scanY - 22, 0, scanY + 22);
    beam.addColorStop(0, 'rgba(0, 238, 255, 0)');
    beam.addColorStop(0.48, 'rgba(92, 243, 255, 0.035)');
    beam.addColorStop(0.5, 'rgba(208, 255, 255, 0.16)');
    beam.addColorStop(0.52, 'rgba(92, 243, 255, 0.035)');
    beam.addColorStop(1, 'rgba(0, 238, 255, 0)');
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = beam;
    ctx.fillRect(projection.left, scanY - 22, projection.width, 44);
    ctx.restore();
  }

  private drawRadarSweep(
    ctx: CanvasRenderingContext2D,
    projection: MapProjection,
    time: number,
  ): void {
    const selected =
      (this.selectedTrackId ? this.nodeById.get(this.selectedTrackId) : null) ??
      this.nodes[0];
    if (!selected) return;
    const radius = Math.max(this.width, this.height) * 1.35;
    const angle = time * 0.42;
    ctx.save();
    ctx.beginPath();
    ctx.rect(projection.left, projection.top, projection.width, projection.height);
    ctx.clip();
    ctx.globalCompositeOperation = 'lighter';

    const conicContext = ctx as CanvasRenderingContext2D & {
      createConicGradient?: (
        startAngle: number,
        x: number,
        y: number,
      ) => CanvasGradient;
    };
    const sweep = conicContext.createConicGradient?.(angle, selected.x, selected.y);
    if (sweep) {
      sweep.addColorStop(0, 'rgba(83, 249, 255, 0.21)');
      sweep.addColorStop(0.08, 'rgba(16, 210, 236, 0.075)');
      sweep.addColorStop(0.16, 'rgba(0, 108, 140, 0)');
      sweep.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = sweep;
      ctx.beginPath();
      ctx.arc(selected.x, selected.y, radius, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.translate(selected.x, selected.y);
      ctx.rotate(angle);
      const wedge = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
      wedge.addColorStop(0, 'rgba(80, 240, 255, 0.16)');
      wedge.addColorStop(1, 'rgba(0, 100, 150, 0)');
      ctx.fillStyle = wedge;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, radius, -0.52, 0);
      ctx.closePath();
      ctx.fill();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }

    ctx.strokeStyle = 'rgba(120, 250, 255, 0.11)';
    ctx.lineWidth = 0.7;
    for (let i = 1; i <= 4; i++) {
      const ringRadius = i * Math.min(this.width, this.height) * 0.16;
      const pulse = 0.55 + 0.45 * Math.sin(time * 0.9 - i * 0.8);
      ctx.globalAlpha = pulse;
      ctx.beginPath();
      ctx.arc(selected.x, selected.y, ringRadius, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawFlightArcs(ctx: CanvasRenderingContext2D, time: number): void {
    if (!this.flightArcs.length) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (const arc of this.flightArcs) {
      const dx = arc.to.x - arc.from.x;
      const dy = arc.to.y - arc.from.y;
      const distance = Math.hypot(dx, dy);
      if (distance < 1) continue;
      const lift = Math.min(this.height * 0.3, 44 + distance * 0.24);
      const control = {
        x: (arc.from.x + arc.to.x) / 2 + (arc.to.y - arc.from.y) * 0.035,
        y: (arc.from.y + arc.to.y) / 2 - lift,
      };
      const gradient = ctx.createLinearGradient(arc.from.x, arc.from.y, arc.to.x, arc.to.y);
      gradient.addColorStop(0, this.alphaColor(arc.color, 0.82));
      gradient.addColorStop(0.55, this.alphaColor(arc.color, 0.34));
      gradient.addColorStop(1, this.alphaColor(arc.destinationColor, 0.78));

      ctx.save();
      ctx.shadowColor = arc.color;
      ctx.shadowBlur = 15;
      ctx.strokeStyle = this.alphaColor(arc.color, 0.14);
      ctx.lineWidth = 3.4;
      ctx.beginPath();
      ctx.moveTo(arc.from.x, arc.from.y);
      ctx.quadraticCurveTo(control.x, control.y, arc.to.x, arc.to.y);
      ctx.stroke();
      ctx.strokeStyle = gradient;
      ctx.lineWidth = 1.45;
      ctx.beginPath();
      ctx.moveTo(arc.from.x, arc.from.y);
      ctx.quadraticCurveTo(control.x, control.y, arc.to.x, arc.to.y);
      ctx.stroke();

      ctx.shadowBlur = 0;
      ctx.strokeStyle = this.alphaColor(arc.destinationColor, 0.68);
      ctx.lineWidth = 1.3;
      ctx.setLineDash([2, 10]);
      ctx.lineDashOffset = -time * 32;
      ctx.beginPath();
      ctx.moveTo(arc.from.x, arc.from.y);
      ctx.quadraticCurveTo(control.x, control.y, arc.to.x, arc.to.y);
      ctx.stroke();
      ctx.restore();

      for (let i = 0; i < 3; i++) {
        const t = (time * 0.11 + i / 3 + arc.to.x * 0.0003) % 1;
        const p = quadraticPoint(arc.from, control, arc.to, t);
        const trail = quadraticPoint(
          arc.from,
          control,
          arc.to,
          Math.max(0, t - 0.018),
        );
        const fade = Math.sin(t * Math.PI);
        ctx.strokeStyle = this.alphaColor(arc.destinationColor, 0.22 * fade);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(trail.x, trail.y);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
        const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 9);
        glow.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
        glow.addColorStop(0.2, this.alphaColor(arc.destinationColor, 0.9));
        glow.addColorStop(1, this.alphaColor(arc.destinationColor, 0));
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 9, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawNodes(ctx: CanvasRenderingContext2D, time: number): void {
    ctx.save();
    for (const [index, node] of this.nodes.entries()) {
      if (!this.isNodeVisible(node)) continue;
      const selected = node.track.id === this.selectedTrackId;
      const hovered = node.track.id === this.hoveredTrackId;
      this.drawLeader(ctx, node);
      this.drawSonar(ctx, node, time, selected, hovered);
      this.drawNode(ctx, node, time, index, selected, hovered);
    }
    for (const node of this.nodes) {
      if (!this.isNodeVisible(node)) continue;
      if (
        node.track.id === this.selectedTrackId ||
        node.track.id === this.hoveredTrackId
      ) {
        this.drawNodeLabel(ctx, node, node.track.id === this.selectedTrackId);
      }
    }
    ctx.restore();
  }

  private drawLeader(ctx: CanvasRenderingContext2D, node: MapNode): void {
    const dx = node.x - node.trueX;
    const dy = node.y - node.trueY;
    if (Math.hypot(dx, dy) < 3) return;
    ctx.save();
    ctx.strokeStyle = this.alphaColor(node.color, 0.34);
    ctx.lineWidth = 0.7;
    ctx.setLineDash([2, 4]);
    ctx.beginPath();
    ctx.moveTo(node.trueX, node.trueY);
    ctx.lineTo(node.x, node.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = this.alphaColor(node.color, 0.46);
    ctx.beginPath();
    ctx.arc(node.trueX, node.trueY, 1.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawSonar(
    ctx: CanvasRenderingContext2D,
    node: MapNode,
    time: number,
    selected: boolean,
    hovered: boolean,
  ): void {
    if (!selected && !hovered) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const waveCount = selected ? 3 : 2;
    for (let i = 0; i < waveCount; i++) {
      const phase = (time * (selected ? 0.72 : 1.05) + i / waveCount) % 1;
      const radius = 7 + phase * (selected ? 48 : 30);
      const alpha = (1 - phase) * (selected ? 0.58 : 0.38);
      ctx.strokeStyle = this.alphaColor(node.color, alpha);
      ctx.lineWidth = selected ? 1.35 : 1;
      ctx.beginPath();
      ctx.arc(node.x, node.y, radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawNode(
    ctx: CanvasRenderingContext2D,
    node: MapNode,
    time: number,
    index: number,
    selected: boolean,
    hovered: boolean,
  ): void {
    const pulse = 0.5 + 0.5 * Math.sin(time * 2.4 + index * 1.3);
    const radius = selected ? 5.2 : hovered ? 4.2 : 3.2;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    const halo = ctx.createRadialGradient(node.x, node.y, 0, node.x, node.y, selected ? 24 : 13);
    halo.addColorStop(0, this.alphaColor(node.color, selected ? 0.92 : 0.64));
    halo.addColorStop(0.22, this.alphaColor(node.color, selected ? 0.44 : 0.23));
    halo.addColorStop(1, this.alphaColor(node.color, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(node.x, node.y, selected ? 24 : 13, 0, Math.PI * 2);
    ctx.fill();

    ctx.shadowColor = node.color;
    ctx.shadowBlur = selected ? 22 : 11;
    ctx.fillStyle = node.color;
    ctx.beginPath();
    ctx.arc(node.x, node.y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.fillStyle = 'rgba(245, 255, 255, 0.96)';
    ctx.beginPath();
    ctx.arc(node.x, node.y, selected ? 2 : 1.35, 0, Math.PI * 2);
    ctx.fill();

    if (selected || hovered) {
      const ringRadius = selected ? 14 : 10;
      ctx.strokeStyle = this.alphaColor(node.color, selected ? 0.92 : 0.65);
      ctx.lineWidth = 1;
      ctx.setLineDash(selected ? [4, 4] : [2, 3]);
      ctx.lineDashOffset = selected ? -time * 14 : 0;
      ctx.beginPath();
      ctx.arc(node.x, node.y, ringRadius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      if (selected) {
        ctx.strokeStyle = this.alphaColor(node.color, 0.58);
        ctx.lineWidth = 1;
        for (let i = 0; i < 4; i++) {
          const angle = time * 0.55 + i * (Math.PI / 2);
          const inner = ringRadius + 3;
          const outer = ringRadius + 7;
          ctx.beginPath();
          ctx.moveTo(
            node.x + Math.cos(angle) * inner,
            node.y + Math.sin(angle) * inner,
          );
          ctx.lineTo(
            node.x + Math.cos(angle) * outer,
            node.y + Math.sin(angle) * outer,
          );
          ctx.stroke();
        }
      }
    } else {
      ctx.globalAlpha = 0.36 + pulse * 0.34;
      ctx.strokeStyle = this.alphaColor(node.color, 0.62);
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.arc(node.x, node.y, 6 + pulse * 2.2, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawNodeLabel(
    ctx: CanvasRenderingContext2D,
    node: MapNode,
    selected: boolean,
  ): void {
    const track = node.track;
    const title = track.nameZh ?? track.name;
    const location = track.country ?? '--';
    const coordinates = track.location
      ? `${Math.abs(track.location.lat).toFixed(2)}°${track.location.lat >= 0 ? 'N' : 'S'}  ${Math.abs(track.location.lng).toFixed(2)}°${track.location.lng >= 0 ? 'E' : 'W'}`
      : '';
    ctx.save();
    ctx.font = `700 13px ${MAP_FONT}`;
    const titleWidth = ctx.measureText(title).width;
    ctx.font = `500 13px ${MAP_FONT}`;
    const metaWidth = ctx.measureText(`${location} // ${coordinates}`).width;
    const labelWidth = Math.max(titleWidth, metaWidth) + 20;
    const labelHeight = 38;
    const projection = this.projection;
    if (!projection) {
      ctx.restore();
      return;
    }
    const left = clamp(
      node.x - labelWidth / 2,
      projection.left + 4,
      projection.left + projection.width - labelWidth - 4,
    );
    let top = node.y - 22 - labelHeight;
    if (top < projection.top + 4) top = node.y + 22;
    top = clamp(top, projection.top + 4, projection.top + projection.height - labelHeight - 4);
    const panel = panelPath(left, top, labelWidth, labelHeight, 7);
    ctx.fillStyle = 'rgba(2, 9, 18, 0.93)';
    ctx.fill(panel);
    ctx.strokeStyle = this.alphaColor(node.color, selected ? 0.86 : 0.54);
    ctx.lineWidth = 1;
    ctx.stroke(panel);
    ctx.fillStyle = this.alphaColor(node.color, 0.55);
    ctx.fillRect(left, top, 2, labelHeight);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `700 13px ${MAP_FONT}`;
    ctx.fillStyle = selected ? '#f2feff' : 'rgba(232, 253, 255, 0.86)';
    ctx.fillText(title, left + 10, top + 12);
    ctx.font = `500 13px ${MAP_FONT}`;
    ctx.fillStyle = this.alphaColor(node.color, 0.78);
    ctx.fillText(`${location} // ${coordinates}`, left + 10, top + 28);

    ctx.strokeStyle = this.alphaColor(node.color, 0.45);
    ctx.beginPath();
    ctx.moveTo(node.x, top + (top < node.y ? labelHeight : 0));
    ctx.lineTo(node.x, node.y - (top < node.y ? 6 : -6));
    ctx.stroke();
    ctx.restore();
  }

  private drawMovingScanline(
    ctx: CanvasRenderingContext2D,
    projection: MapProjection,
    now: number,
  ): void {
    const y = projection.top + ((now * 0.022) % projection.height);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = 'rgba(180, 253, 255, 0.2)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(projection.left, y);
    ctx.lineTo(projection.left + projection.width, y);
    ctx.stroke();
    ctx.restore();
  }

  private drawProfile(now: number): void {
    const ctx = this.profileCtx;
    const canvas = this.profileCanvas;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(0, Math.floor(rect.width));
    const height = Math.max(0, Math.floor(rect.height));
    if (!ctx || width < 20 || height < 20) return;
    const dpr = MAP_DPR();
    if (width !== this.profileWidth || height !== this.profileHeight) {
      this.profileWidth = width;
      this.profileHeight = height;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const bg = ctx.createLinearGradient(0, 0, 0, height);
    bg.addColorStop(0, '#05070f');
    bg.addColorStop(1, '#02040b');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    ctx.strokeStyle = 'rgba(84, 198, 217, 0.08)';
    ctx.lineWidth = 0.6;
    for (let x = 0; x < width; x += 18) {
      ctx.beginPath();
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, height);
      ctx.stroke();
    }
    for (let y = 0; y < height; y += 18) {
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(width, y + 0.5);
      ctx.stroke();
    }
    ctx.restore();

    const track = this.profileTrack;
    if (!track || this.profileSamples.length < 3) {
      ctx.fillStyle = 'rgba(105, 210, 226, 0.3)';
      ctx.font = `500 13px ${MAP_FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText('AWAITING CIRCUIT TELEMETRY', width / 2, height / 2);
      return;
    }

    const samples = this.profileSamples;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const sample of samples) {
      minX = Math.min(minX, sample.x);
      maxX = Math.max(maxX, sample.x);
      minZ = Math.min(minZ, sample.z);
      maxZ = Math.max(maxZ, sample.z);
    }
    const padX = 22;
    const padY = 18;
    const scale = Math.min(
      (width - padX * 2) / Math.max(1, maxX - minX),
      (height - padY * 2) / Math.max(1, maxZ - minZ),
    );
    const offsetX = (width - (maxX - minX) * scale) / 2;
    const offsetY = (height - (maxZ - minZ) * scale) / 2;
    const project = (x: number, z: number): ProjectedPoint => ({
      x: offsetX + (x - minX) * scale,
      y: offsetY + (z - minZ) * scale,
    });
    const projected = samples.map((sample) => project(sample.x, sample.z));
    const path = new Path2D();
    projected.forEach((point, index) => {
      if (index === 0) path.moveTo(point.x, point.y);
      else path.lineTo(point.x, point.y);
    });
    path.closePath();

    const glow = ctx.createRadialGradient(
      width * 0.5,
      height * 0.46,
      0,
      width * 0.5,
      height * 0.46,
      width * 0.58,
    );
    glow.addColorStop(0, this.alphaColor(track.neonColor, 0.055));
    glow.addColorStop(1, this.alphaColor(track.neonColor, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 9;
    ctx.stroke(path);
    ctx.shadowColor = track.neonColor;
    ctx.shadowBlur = 15;
    ctx.strokeStyle = this.alphaColor(track.neonColor, 0.2);
    ctx.lineWidth = 4.2;
    ctx.stroke(path);
    ctx.shadowBlur = 5;
    ctx.strokeStyle = this.alphaColor(track.neonColor, 0.95);
    ctx.lineWidth = 1.35;
    ctx.stroke(path);
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(225, 255, 255, 0.6)';
    ctx.lineWidth = 0.55;
    ctx.stroke(path);

    ctx.strokeStyle = this.alphaColor(track.neonColor, 0.42);
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 12]);
    ctx.lineDashOffset = -now * 0.018;
    ctx.stroke(path);
    ctx.restore();

    this.drawProfileDirectionChevrons(ctx, projected, track.neonColor);
    this.drawProfileStartLine(ctx, projected, track.neonColor);
    this.drawProfileCar(ctx, projected, track.neonColor, now);
    this.drawProfileCorners(ctx, width, height, track.neonColor);
  }

  private drawProfileDirectionChevrons(
    ctx: CanvasRenderingContext2D,
    points: readonly ProjectedPoint[],
    color: string,
  ): void {
    ctx.save();
    ctx.fillStyle = this.alphaColor(color, 0.4);
    for (const fraction of [0.18, 0.42, 0.68, 0.9]) {
      const index = Math.floor(fraction * points.length) % points.length;
      const point = points[index]!;
      const ahead = points[(index + 2) % points.length]!;
      const angle = Math.atan2(ahead.y - point.y, ahead.x - point.x);
      ctx.save();
      ctx.translate(point.x, point.y);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(3.5, 0);
      ctx.lineTo(-2.2, -2.5);
      ctx.lineTo(-2.2, 2.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  private drawProfileStartLine(
    ctx: CanvasRenderingContext2D,
    points: readonly ProjectedPoint[],
    color: string,
  ): void {
    const start = points[0]!;
    const ahead = points[2] ?? points[1]!;
    const angle = Math.atan2(ahead.y - start.y, ahead.x - start.x);
    ctx.save();
    ctx.translate(start.x, start.y);
    ctx.rotate(angle);
    ctx.strokeStyle = 'rgba(244, 255, 255, 0.9)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, -6);
    ctx.lineTo(0, 6);
    ctx.stroke();
    ctx.strokeStyle = this.alphaColor(color, 0.8);
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(2, -5);
    ctx.lineTo(2, 5);
    ctx.stroke();
    ctx.restore();
  }

  private drawProfileCar(
    ctx: CanvasRenderingContext2D,
    points: readonly ProjectedPoint[],
    color: string,
    now: number,
  ): void {
    if (!this.profileTotalTime) return;
    const elapsed = (now - this.profileStartedAt) * 0.001;
    const targetTime = (elapsed % 4.8) / 4.8 * this.profileTotalTime;
    const samples = this.profileSamples;
    let index = 0;
    while (
      index < samples.length - 1 &&
      samples[index + 1]!.time <= targetTime
    ) {
      index++;
    }
    const current = samples[index]!;
    const next = samples[(index + 1) % samples.length]!;
    const segmentTime = Math.max(0.0001, next.time - current.time);
    const ratio = clamp((targetTime - current.time) / segmentTime, 0, 1);
    const pointA = points[index]!;
    const pointB = points[(index + 1) % points.length]!;
    const px = pointA.x + (pointB.x - pointA.x) * ratio;
    const py = pointA.y + (pointB.y - pointA.y) * ratio;
    const angle = Math.atan2(pointB.y - pointA.y, pointB.x - pointA.x);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 1; i <= 14; i++) {
      const trailTarget = targetTime - i * (this.profileTotalTime * 0.006);
      let trailIndex = index;
      while (
        trailIndex > 0 &&
        samples[trailIndex]!.time > trailTarget
      ) {
        trailIndex--;
      }
      const trail = points[trailIndex]!;
      const alpha = (1 - i / 15) * 0.28;
      ctx.fillStyle = this.alphaColor(color, alpha);
      ctx.beginPath();
      ctx.arc(trail.x, trail.y, 1.7 * (1 - i / 17), 0, Math.PI * 2);
      ctx.fill();
    }

    const halo = ctx.createRadialGradient(px, py, 0, px, py, 18);
    halo.addColorStop(0, this.alphaColor(color, 0.9));
    halo.addColorStop(0.2, this.alphaColor(color, 0.4));
    halo.addColorStop(1, this.alphaColor(color, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(px, py, 18, 0, Math.PI * 2);
    ctx.fill();

    ctx.translate(px, py);
    ctx.rotate(angle);
    ctx.shadowColor = color;
    ctx.shadowBlur = 14;
    ctx.fillStyle = 'rgba(250, 255, 255, 0.98)';
    ctx.beginPath();
    ctx.moveTo(5.8, 0);
    ctx.lineTo(-3.2, -3.3);
    ctx.lineTo(-1.2, 0);
    ctx.lineTo(-3.2, 3.3);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = this.alphaColor(color, 0.95);
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.restore();

  }

  private drawProfileCorners(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    color: string,
  ): void {
    ctx.save();
    ctx.strokeStyle = this.alphaColor(color, 0.6);
    ctx.lineWidth = 1;
    const corners: ReadonlyArray<readonly [number, number, number, number]> = [
      [6, 6, 1, 1],
      [width - 6, 6, -1, 1],
      [6, height - 6, 1, -1],
      [width - 6, height - 6, -1, -1],
    ];
    for (const [x, y, sx, sy] of corners) {
      ctx.beginPath();
      ctx.moveTo(x + sx * 11, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y + sy * 11);
      ctx.stroke();
    }
    ctx.restore();
  }

  private buildProfileSamples(track: TrackConfig): ProfileSample[] {
    const outline = this.outlineProvider(track);
    if (outline.length < 3) return [];
    const samples: ProfileSample[] = [];
    let cumulative = 0;
    for (let i = 0; i < outline.length; i++) {
      const previous = outline[(i - 1 + outline.length) % outline.length]!;
      const current = outline[i]!;
      const next = outline[(i + 1) % outline.length]!;
      const inAngle = Math.atan2(current.z - previous.z, current.x - previous.x);
      const outAngle = Math.atan2(next.z - current.z, next.x - current.x);
      let turn = Math.abs(outAngle - inAngle);
      while (turn > Math.PI) turn = Math.abs(turn - Math.PI * 2);
      const speed = clamp(1 - (turn / Math.PI) * 1.8, 0.3, 1);
      cumulative += Math.hypot(current.x - previous.x, current.z - previous.z) / speed;
      samples.push({ x: current.x, z: current.z, time: cumulative });
    }
    const first = outline[0]!;
    const last = outline[outline.length - 1]!;
    cumulative += Math.hypot(first.x - last.x, first.z - last.z);
    samples.push({ x: first.x, z: first.z, time: cumulative });
    return samples;
  }

  private alphaColor(hex: string, alpha: number): string {
    const value = hex.replace('#', '');
    const normalized = value.length === 3
      ? value.replace(/(.)/g, '$1$1')
      : value.padEnd(6, '0');
    const int = Number.parseInt(normalized, 16);
    if (!Number.isFinite(int)) return `rgba(120, 240, 255, ${alpha})`;
    return `rgba(${(int >> 16) & 255}, ${(int >> 8) & 255}, ${int & 255}, ${alpha})`;
  }
}

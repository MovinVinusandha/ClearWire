export type Coordinate = { latitude: number; longitude: number };
export type Screen = { x: number; y: number };
export type Size = { width: number; height: number };
export type Camera = Coordinate & { scale: number; stretch: number };

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const wrap = (longitude: number) => ((longitude + 180) % 360 + 360) % 360 - 180;

export function place(point: Coordinate, camera: Camera, size: Size): Screen {
  return {
    x: size.width / 2 + wrap(point.longitude - camera.longitude) * camera.scale * camera.stretch,
    y: size.height / 2 + (camera.latitude - point.latitude) * camera.scale,
  };
}

export function centerMap(origin: Coordinate, size: Size): Camera {
  const distanceToPole = Math.max(1, 90 - Math.abs(origin.latitude));
  return {
    ...origin,
    stretch: Math.max(.32, Math.cos(origin.latitude * Math.PI / 180)),
    scale: clamp(Math.max(Math.min(size.width, size.height) / 18, size.height / (2 * distanceToPole)), 1, 128),
  };
}

export function fitMap(points: Coordinate[], size: Size): Camera {
  if (!points.length) {
    return { latitude: 9, longitude: 0, stretch: 1, scale: Math.max(size.width / 360, size.height / 180, 1) };
  }
  // Cut the longitude circle at its largest empty gap so nearby traffic across ±180° stays together.
  const meridians = points.map(({ longitude }) => longitude).sort((first, second) => first - second);
  let from = meridians[0];
  let span = 360;
  for (let index = 0; index < meridians.length; index++) {
    const next = meridians[index + 1] ?? meridians[0] + 360;
    const coverage = 360 + meridians[index] - next;
    if (coverage < span) {
      from = next;
      span = coverage;
    }
  }
  let south = 90;
  let north = -90;
  for (const { latitude } of points) {
    south = Math.min(south, latitude);
    north = Math.max(north, latitude);
  }
  const latitude = (south + north) / 2;
  const stretch = Math.max(.32, Math.cos(latitude * Math.PI / 180));
  const padding = Math.min(54, size.width * .10, size.height * .12);
  const scale = Math.max(.5, Math.min(
    (size.width - 2 * padding) / Math.max(13, span * stretch),
    (size.height - 2 * padding) / Math.max(11, north - south),
  ));
  return { longitude: wrap(from + span / 2), latitude, scale, stretch };
}

export function constrainMap(camera: Camera, size: Size): Camera {
  const scale = Math.max(camera.scale, size.height / 180);
  const limit = Math.max(0, 90 - size.height / (2 * scale));
  return { ...camera, scale, latitude: clamp(camera.latitude, -limit, limit) };
}

export function moveMap(camera: Camera, delta: Screen): Camera {
  return {
    ...camera,
    longitude: wrap(camera.longitude - delta.x / (camera.scale * camera.stretch)),
    latitude: clamp(camera.latitude + delta.y / camera.scale, -90, 90),
  };
}

export function zoomMap(camera: Camera, size: Size, pivot: Screen, factor: number): Camera {
  const scale = clamp(camera.scale * factor, Math.max(.5, size.height / 180), 128);
  const ratio = 1 - scale / camera.scale;
  return moveMap({ ...camera, scale }, { x: (pivot.x - size.width / 2) * ratio, y: (pivot.y - size.height / 2) * ratio });
}

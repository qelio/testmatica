export type Device = {
  id: string;
  name: string;
  chip: string;
  ram: number;
  seen: string | null;
  version: string;
  auto: boolean;
  network: boolean;
  paused: boolean;
  revoked: boolean;
};
export type Unit = {
  id: string;
  order: string;
  device: string | null;
  checked: number;
  frames: number;
  tries: number;
  until: string | null;
  finished: string | null;
};
export type Snapshot = {
  network_enabled?: boolean;
  at: string;
  devices: Device[];
  units: Unit[];
  orders: {
    id: string;
    scope: string;
    created: string;
    state: string;
    expires: string;
  }[];
  history: { hour: string; device: string; count: number; ms: number }[];
};

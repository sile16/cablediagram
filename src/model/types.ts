/**
 * Core data model. A Project is fully serializable (JSON) and is the single
 * source of truth for both the rendered diagram and the port-map export.
 *
 * Devices live in a single rack at rack-unit positions. The renderer turns RU
 * positions into "world units": purerackdiagram images are ~260 px per rack
 * unit and ~2625 px wide, so world units match that scale and Pure images are
 * placed 1:1. See RU_HEIGHT / RACK_WIDTH.
 */

/** Height of one rack unit in world units (matches purerackdiagram's PNG scale). */
export const RU_HEIGHT = 260;
/** Width of a 19" device faceplate including rack ears, in world units. */
export const RACK_WIDTH = 2625;

/** Physical cage / receptacle on a device port. */
export type PortCage =
  | 'rj45'
  | 'sfp' // SFP / SFP+ / SFP28 / SFP56 / FC SFP
  | 'qsfp' // QSFP+ / QSFP28 / QSFP56
  | 'qsfpdd'
  | 'osfp' // OSFP (400G / 800G); does not accept QSFP modules
  | 'lc' // passive LC duplex adapter (patch panel)
  | 'mpo' // passive MPO adapter (patch panel)
  | 'sas'; // SAS / mini-SAS HD (legacy shelves)

/** Protocol family a port speaks. `passive` = patch panel, carries anything. */
export type PortProtocol = 'eth' | 'fc' | 'sas' | 'passive';

/** Speeds are lower-case strings as purerackdiagram reports them, e.g. "25g". */
export type Speed = string;

export interface PortDef {
  /** Unique within its device. Stable across re-fetches (name + occurrence). */
  id: string;
  /** Vendor port name as printed on the hardware, e.g. "ct0.fc4" or "Eth1/12". */
  name: string;
  /** Device-local position of the port's center. */
  x: number;
  y: number;
  cage: PortCage;
  protocol: PortProtocol;
  speeds: Speed[];
  /** Pure services: management, data, replication, shelf, chassis uplink, reserved, Cross Connect. */
  services: string[];
  /** Controller / module / unit grouping, e.g. "ct0", "fm1", "unit1". */
  group?: string;
  /** Pure-shipped optic info for the storage side. */
  shippedOpticSpeed?: Speed;
  /** Number of electrical lanes for breakout (QSFP = 4, QSFP-DD = 8). */
  lanes?: number;
  /** Rendering hint: which way the cage opening faces (for port glyph drawing). */
  row?: 'top' | 'bottom';
  /** Pure PCI slot / card info when known. */
  pciSlot?: number;
  pciCard?: string;
}

export type DeviceRole = 'array' | 'mgmt' | 'fc' | 'data' | 'patch' | 'server' | 'other';

export interface PureSource {
  /** Normalized purerackdiagram API URL with face=back, without json flags. Images for both faces derive from it. */
  url: string;
  family: 'fa' | 'fb';
  model: string;
  /** Rack units reported by purerackdiagram (includes shelves / XFMs). */
  ru: number;
  /** Natural pixel sizes of the rear (ports) and front images. */
  rear: { width: number; height: number };
  front?: { width: number; height: number };
}

export type Face = 'front' | 'rear';

export interface Device {
  id: string;
  /** User-facing name, used in exports (e.g. "MGMT-SW-A"). */
  name: string;
  role: DeviceRole;
  /** 'pure' devices come from purerackdiagram, others from the local catalog. */
  kind: 'pure' | 'catalog';
  /** Catalog model id for catalog devices; Pure model string for Pure devices. */
  model: string;
  /** The rack the device is in (Rack.id). */
  rackId: string;
  /** Lowest rack unit the device occupies (1 = bottom of rack). */
  ru: number;
  /** Height in rack units. */
  heightRu: number;
  /** Faceplate width in world units (height is heightRu * RU_HEIGHT). */
  width: number;
  /** Which rack face the device's ports are on. Pure ports are always on the rear. */
  portsFace: Face;
  ports: PortDef[];
  /** User overrides for port labels, keyed by port id. */
  portLabels: Record<string, string>;
  pure?: PureSource;
  /** Chassis depth in mm (3D model). Defaults by role, see model/physical.ts. */
  depthMm?: number;
  /** Which rack rails the chassis is fixed to. Defaults: Pure systems and servers front, switches / panels on the rails of their port face. */
  mount?: Face;
  /** Slides out on its rails while cabled, so each cable needs a service loop (default: servers only). */
  serviceLoop?: boolean;
}

export interface Endpoint {
  deviceId: string;
  portId: string;
  /** Optic/transceiver installed in this port; null = none / integrated in cable. */
  optic: string | null;
  /** For the single (QSFP) end of a breakout cable: which lane, 1-based. */
  lane?: number;
}

export type CategoryId = 'mgmt' | 'fc' | 'eth' | 'replication' | 'shelf' | 'uplink' | 'other';

export interface Connection {
  id: string;
  /** By convention `a` is the storage / source side, `b` the switch / panel side. */
  a: Endpoint;
  b: Endpoint;
  cable: string;
  category: CategoryId;
  /** SAN / network fabric (A/B) when applicable. */
  fabric?: 'A' | 'B';
  /** True when created by auto-cabling and never edited; auto re-runs may replace it. */
  auto: boolean;
  label?: string;
  lengthM?: number;
  notes?: string;
}

export type RoutingStyle = 'rounded' | 'curvy';
export const ROUTING_STYLES: RoutingStyle[] = ['rounded', 'curvy'];

export interface ViewSettings {
  face: Face;
  routing: RoutingStyle;
  /** Add routing channels between devices (not to scale). Off by default: devices sit flush at true RU scale. */
  cableChannels: boolean;
  /** Collapse runs of empty rack units into a short break. */
  collapseEmpty: boolean;
  hiddenCategories: CategoryId[];
  showPortLabels: boolean;
  showCableLabels: boolean;
}

/** Bumped whenever the saved project shape changes. Files with another version are refused. */
export const PROJECT_VERSION = 2;

export interface Project {
  /** 2 = multiple racks + cable trays. Version 1 files (one `rack`) are upgraded on load. */
  version: 2;
  id: string;
  name: string;
  notes: string;
  /** At least one rack. Devices refer to their rack by id. */
  racks: Rack[];
  /** Overhead cable trays on the floor plan. */
  trays: CableTray[];
  /** Extra length added to every routed cable for service loops / dressing, in metres. Default 0.5. */
  cableSlackM?: number;
  /** How cables between racks run: up to the overhead trays (default) or down under the raised floor. */
  cableRoute?: CableRoute;
  devices: Device[];
  connections: Connection[];
  view: ViewSettings;
  /** Options used for the last auto-cabling run, so re-runs are repeatable. */
  autoOptions: AutoCableOptions;
  updatedAt: string;
}

export type CableRoute = 'overhead' | 'underfloor';

export const DEFAULT_RACK_ID = 'rack_1';

/** Clockwise rotation on the floor plan. 0 = the rack front faces "down" the plan (+y). */
export type RackRotation = 0 | 90 | 180 | 270;

/** A point on the floor plan, in mm. x to the right, y down the plan. */
export interface FloorPoint {
  x: number;
  y: number;
}

export interface Rack {
  id: string;
  name: string;
  heightRu: number;
  /** Cabinet outer width and depth in mm (3D model and cable lengths). Defaults: 600 × 1200. */
  widthMm?: number;
  depthMm?: number;
  /** Vendor cabinet model (catalog/racks.ts id); its dimensions fill in anything not set here. */
  model?: string;
  /** Front-to-rear mounting rail spacing, in mm (most cabinets have adjustable rails). */
  railDepthMm?: number;
  /** Front of the cabinet to the front mounting rail, in mm. */
  frontSetbackMm?: number;
  /** Floor-plan position of the cabinet centre, in mm. */
  x: number;
  y: number;
  rotation: RackRotation;
}

/** An overhead cable tray: a path on the floor plan at a height above the floor. */
export interface CableTray {
  id: string;
  name: string;
  /** At least two points. */
  points: FloorPoint[];
  /** Overhead trays: height of the tray bottom above the floor. Under-floor trays: depth of the tray bottom below the tile surface. In mm. */
  heightMm: number;
  widthMm: number;
  /** Under the raised floor instead of overhead (the default). Cables use the trays of the project's `cableRoute`. */
  level?: 'underfloor';
}

export type DataMedia = 'sr-optics' | 'lr-optics' | 'bidi' | 'dac' | 'aoc';

export interface AutoCableOptions {
  mgmtPerController: 1 | 2;
  /** 0 = all eligible ports. */
  fcPortsPerController: number;
  /** 0 = all eligible ports. */
  ethPortsPerController: number;
  includeReplication: boolean;
  includeShelf: boolean;
  /** Cable the out-of-band mgmt port of FC switches (and other catalog gear) to the management switches. */
  switchMgmt: boolean;
  /** Cable the out-of-band mgmt port of Ethernet data switches. Off by default: they are usually managed from an existing OOB network. */
  dataSwitchMgmt: boolean;
  dataMedia: DataMedia;
  fiber: 'om3' | 'om4' | 'om5' | 'os2';
  copper: 'cat6' | 'cat6a';
}

export const DEFAULT_AUTO_OPTIONS: AutoCableOptions = {
  mgmtPerController: 1,
  fcPortsPerController: 0,
  ethPortsPerController: 0,
  includeReplication: true,
  includeShelf: true,
  switchMgmt: true,
  dataSwitchMgmt: false,
  dataMedia: 'sr-optics',
  fiber: 'om4',
  copper: 'cat6',
};

export const DEFAULT_VIEW: ViewSettings = {
  face: 'rear',
  routing: 'rounded',
  cableChannels: false,
  collapseEmpty: true,
  hiddenCategories: [],
  showPortLabels: false,
  showCableLabels: false,
};

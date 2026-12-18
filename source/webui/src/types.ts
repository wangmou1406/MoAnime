export type PageId = 'overview' | 'workloads' | 'deployments' | 'resources' | 'logs' | 'nodes' | 'settings';
export type ThemeId = 'glass' | 'mica' | 'classic';
export type ColorMode = 'light' | 'dark' | 'system';
export type Density = 'comfortable' | 'compact';
export type BackgroundPreset = 'theme' | 'aurora' | 'dawn' | 'dusk' | 'minimal' | 'custom';
export type FontStyle = 'theme' | 'serif' | 'mono';

export interface Personalization {
  accent: string | null;
  pageWidth: number | null;
  panelOpacity: number | null;
  panelBlur: number | null;
  panelSaturate: number | null;
  panelRadius: number | null;
  fontStyle: FontStyle;
  background: BackgroundPreset;
  wallpaper: string | null;
  wallpaperDim: number;
  wallpaperBlur: number;
  reduceMotion: boolean;
  showRail: boolean;
  customCss: string;
}
export type Role = 'admin' | 'viewer';
export type DemoState = 'ready' | 'loading' | 'empty' | 'error' | 'forbidden';
export type WorkloadStatus = 'running' | 'stopped' | 'error' | 'restarting';
export type WorkloadKind = 'Deployment' | 'StatefulSet' | 'DaemonSet' | 'Job';
export type DeploymentStatus = 'success' | 'deploying' | 'failed' | 'queued';
export type ResourceTab = 'images' | 'volumes' | 'networks';
export type SettingsTab = 'general' | 'appearance' | 'access' | 'preview';
export type LogLevel = 'info' | 'warn' | 'error' | 'debug';

export interface EnvVar {
  key: string;
  value: string;
  secret?: boolean;
}

export interface Workload {
  id: string;
  name: string;
  kind: WorkloadKind;
  namespace: string;
  status: WorkloadStatus;
  ready: number;
  desired: number;
  image: string;
  cpu: number;
  memory: number;
  cpuLimit: number;
  memoryLimit: number;
  ports: number[];
  restarts: number;
  node: string;
  updatedAt: string;
  updatedOrder: number;
  createdAt: string;
  labels: string[];
  env: EnvVar[];
  issue?: string;
}

export interface Deployment {
  id: string;
  name: string;
  version: string;
  environment: string;
  source: string;
  status: DeploymentStatus;
  updatedAt: string;
  updatedOrder: number;
  actor: string;
  commit: string;
  template: string;
  progress?: number;
  note?: string;
}

export interface ImageResource {
  id: string;
  repository: string;
  tag: string;
  digest: string;
  sizeMB: number;
  layers: number;
  pulledAt: string;
  updateAvailable?: boolean;
  updateTo?: string;
}

export interface VolumeResource {
  id: string;
  name: string;
  mountPath: string;
  driver: string;
  sizeGB: number;
  usedGB: number;
  attachedTo: string;
  createdAt: string;
}

export interface NetworkResource {
  id: string;
  name: string;
  type: 'bridge' | 'overlay';
  subnet: string;
  gateway: string;
  usedIps: number;
  totalIps: number;
  createdAt: string;
  isProtected?: boolean;
}

export interface LogEntry {
  id: string;
  time: string;
  level: LogLevel;
  service: string;
  message: string;
}

export interface NodeInfo {
  id: string;
  name: string;
  role: string;
  status: 'ready' | 'not-ready';
  address: string;
  version: string;
  zone: string;
  os: string;
  cpuPercent: number;
  memoryPercent: number;
  pods: number;
  uptime: string;
}

export interface ActivityItem {
  id: string;
  actor: string;
  action: string;
  target?: string;
  time: string;
  tone?: 'neutral' | 'good' | 'warn' | 'danger';
}

export interface Member {
  id: string;
  name: string;
  email: string;
  role: '所有者' | '管理员' | '运维' | '只读访客';
  mfa: boolean;
  lastSeen: string;
  color: string;
}

export interface WorkspaceSettings {
  name: string;
  slug: string;
  region: string;
  timezone: string;
}

export interface DeployTemplate {
  id: string;
  name: string;
  description: string;
  image: string;
  port: number;
  replicas: number;
  icon: 'globe' | 'database' | 'bolt' | 'box' | 'sparkles';
  meta: string;
}

export interface ToastMessage {
  id: number;
  tone: 'success' | 'info' | 'warning' | 'danger';
  title: string;
  description?: string;
}

export interface ConfirmOptions {
  title: string;
  description: string;
  confirmLabel?: string;
  tone?: 'primary' | 'danger';
  onConfirm: () => void | Promise<void>;
}

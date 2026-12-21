import {
  LayoutDashboard,
  TrendingUp,
  Package,
  Tags,
  FileUp,
  ShoppingCart,
  Settings as SettingsIcon,
} from 'lucide-react';

// id -> route path. Page components keep calling onNavigate('inventory') etc.
export const PAGES = {
  dashboard: { path: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  forecast: { path: '/forecast', label: 'Demand Forecast', icon: TrendingUp },
  inventory: { path: '/inventory', label: 'Inventory', icon: Package },
  markup: { path: '/markup', label: 'Markup Rules', icon: Tags },
  'sales-import': { path: '/sales-import', label: 'Sales Import', icon: FileUp },
  pos: { path: '/pos', label: 'POS / Sales', icon: ShoppingCart },
  settings: { path: '/settings', label: 'Settings', icon: SettingsIcon },
};

export const MANAGER_NAV = [
  { label: 'Overview', items: ['dashboard', 'forecast', 'inventory'] },
  { label: 'Sales', items: ['pos', 'sales-import'] },
  { label: 'Pricing', items: ['markup'] },
  { label: 'Account', items: ['settings'] },
];

export const SALESMAN_NAV = [
  { label: 'Sales', items: ['pos'] },
  { label: 'Account', items: ['settings'] },
];

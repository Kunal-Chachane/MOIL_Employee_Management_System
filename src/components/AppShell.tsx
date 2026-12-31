import React, { useState } from 'react';
import {
  LayoutDashboard,
  Users,
  BookUser,
  GraduationCap,
  CalendarDays,
  FileSpreadsheet,
  QrCode,
  MessageSquareText,
  BarChart3,
  MessageSquareCode,
  Link2,
  FileDown,
  ShieldCheck,
  History,
  Settings,
  LogOut,
  Menu,
  X,
  Search,
  Upload,
} from 'lucide-react';
import { MOIL_LOGO_URL, NAV_ITEMS } from '../lib/constants';
import { NavSectionId } from '../types';
import { useAuth } from '../context/AuthContext';
import { PWAInstallButton } from './PWAInstallButton';
import { OfflineIndicator } from './OfflineIndicator';

const ICON_MAP: Record<NavSectionId, React.ComponentType<{ className?: string }>> = {
  dashboard: LayoutDashboard,
  employees: Users,
  directory: BookUser,
  trainings: GraduationCap,
  'training-calendar': CalendarDays,
  'training-records': FileSpreadsheet,
  'qr-codes': QrCode,
  feedback: MessageSquareText,
  'feedback-analytics': BarChart3,
  sms: MessageSquareCode,
  surveymonkey: Link2,
  reports: FileDown,
  users: ShieldCheck,
  'audit-logs': History,
  settings: Settings,
};

interface AppShellProps {
  activeSection: NavSectionId;
  onSelectSection: (section: NavSectionId) => void;
  globalSearch: string;
  onGlobalSearchChange: (val: string) => void;
  onOpenExcelImport: () => void;
  children: React.ReactNode;
}

export function AppShell({
  activeSection,
  onSelectSection,
  globalSearch,
  onGlobalSearchChange,
  onOpenExcelImport,
  children,
}: AppShellProps) {
  const { profile, isAdmin, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);

  const visibleItems = NAV_ITEMS.filter((item) => !item.adminOnly || isAdmin);
  const groups = ['Core', 'Training & QR', 'Feedback & Integrations', 'Administration'] as const;
  const activeItem = NAV_ITEMS.find((i) => i.id === activeSection);

  const handleNavClick = (id: NavSectionId) => {
    onSelectSection(id);
    setMobileOpen(false);
  };

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full bg-[#0F2744] text-slate-200 select-none">
      {/* Brand */}
      <div className="h-16 px-5 flex items-center justify-between border-b border-white/10 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src={MOIL_LOGO_URL}
            alt="MOIL Limited official logo"
            className="w-9 h-9 rounded-full bg-white p-0.5 object-contain shrink-0 shadow-sm"
          />
          <div className="min-w-0">
            <span className="block font-display font-semibold text-white text-sm leading-tight whitespace-nowrap truncate">
              MOIL Employee 360
            </span>
            <span className="block text-[10px] text-slate-300 leading-tight truncate mt-0.5">
              Miniratna PSU · Nagpur
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden text-slate-300 hover:text-white p-1.5 rounded-md hover:bg-white/10 cursor-pointer"
          aria-label="Close navigation"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto py-4 px-3 space-y-5" aria-label="Main navigation">
        {groups.map((groupName) => {
          const items = visibleItems.filter((i) => i.group === groupName);
          if (items.length === 0) return null;
          return (
            <div key={groupName}>
              <p className="px-3 mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400/90">
                {groupName}
              </p>
              <div className="space-y-0.5">
                {items.map((item) => {
                  const Icon = ICON_MAP[item.id];
                  const active = activeSection === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNavClick(item.id)}
                      aria-current={active ? 'page' : undefined}
                      className={`w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-colors duration-150 whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-[#B91C1C] text-white shadow-sm'
                          : 'text-slate-300 hover:bg-white/8 hover:text-white'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      {/* Install App & Account Footer */}
      <div className="p-3 border-t border-white/10 shrink-0 bg-[#09182B]/40 space-y-2.5">
        <PWAInstallButton variant="sidebar" />
        <div className="flex items-center gap-2.5 px-2 py-1">
          <div className="w-8 h-8 rounded-full bg-white/15 flex items-center justify-center text-xs font-semibold text-white shrink-0">
            {(profile?.displayName || profile?.email || 'U').slice(0, 1).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-white truncate">
              {profile?.displayName || profile?.email}
            </p>
            <p className="text-[11px] text-slate-400 capitalize">
              {profile?.role || 'viewer'} role
            </p>
          </div>
          <button
            type="button"
            onClick={logout}
            title="Sign out"
            className="p-1.5 text-slate-300 hover:text-white hover:bg-white/10 rounded-md transition-colors shrink-0 cursor-pointer"
            aria-label="Sign out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  const bottomNavItems: Array<{
    id: NavSectionId | 'more';
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
    { id: 'employees', label: 'Employees', icon: Users },
    { id: 'training-calendar', label: 'Calendar', icon: CalendarDays },
    { id: 'feedback', label: 'Feedback', icon: MessageSquareText },
    { id: 'more', label: 'Menu', icon: Menu },
  ];

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] overflow-x-hidden">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen no-print border-r border-[#09182B]/20">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-slate-900/50 backdrop-blur-[2px]"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative w-64 max-w-[82vw] h-full z-10 shadow-2xl">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-white/95 backdrop-blur-sm border-b border-slate-200 px-3 sm:px-6 sticky top-0 z-30 no-print">
          <div className="h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="lg:hidden p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md -ml-1.5 cursor-pointer"
                aria-label="Open navigation"
              >
                <Menu className="w-5 h-5" />
              </button>
              <img
                src={MOIL_LOGO_URL}
                alt="MOIL Limited official logo"
                className="w-7 h-7 rounded-full bg-white ring-1 ring-slate-200 object-contain shrink-0 lg:hidden"
              />
              <div className="flex items-center gap-2 text-sm min-w-0">
                <span className="hidden sm:inline text-slate-400 whitespace-nowrap font-medium">
                  MOIL
                </span>
                <span className="hidden sm:inline text-slate-300">/</span>
                <h1 className="font-display font-semibold text-slate-900 whitespace-nowrap truncate text-sm sm:text-[15px]">
                  {activeItem?.label || 'Dashboard'}
                </h1>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setMobileSearchOpen((v) => !v)}
                className="md:hidden p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer"
                aria-label="Toggle search"
              >
                {mobileSearchOpen ? <X className="w-5 h-5" /> : <Search className="w-5 h-5" />}
              </button>

              <div className="hidden md:flex items-center relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
                <input
                  type="text"
                  value={globalSearch}
                  onChange={(e) => {
                    onGlobalSearchChange(e.target.value);
                    if (
                      activeSection !== 'directory' &&
                      activeSection !== 'employees' &&
                      e.target.value.trim().length > 1
                    ) {
                      onSelectSection('directory');
                    }
                  }}
                  placeholder="Search Emp ID, name, mine..."
                  className="pl-9 pr-8 py-1.5 w-52 xl:w-64 text-sm bg-slate-50 border border-slate-200 rounded-md transition-colors hover:border-slate-300 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0F2744]/15 focus:border-[#0F2744]"
                />
                {globalSearch && (
                  <button
                    type="button"
                    onClick={() => onGlobalSearchChange('')}
                    className="absolute right-2 p-0.5 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                    aria-label="Clear global search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="hidden sm:block">
                <PWAInstallButton variant="header" />
              </div>

              {isAdmin && (
                <button
                  type="button"
                  onClick={onOpenExcelImport}
                  aria-label="Import Excel"
                  className="inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-2 text-xs font-medium text-white bg-[#B91C1C] hover:bg-[#991B1B] active:scale-[0.98] rounded-md transition-all whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Import Excel</span>
                </button>
              )}
            </div>
          </div>

          {mobileSearchOpen && (
            <div className="md:hidden pb-3 pt-1">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
                <input
                  type="text"
                  value={globalSearch}
                  autoFocus
                  onChange={(e) => {
                    onGlobalSearchChange(e.target.value);
                    if (
                      activeSection !== 'directory' &&
                      activeSection !== 'employees' &&
                      e.target.value.trim().length > 1
                    ) {
                      onSelectSection('directory');
                    }
                  }}
                  placeholder="Search Emp ID, name, mine..."
                  className="w-full pl-9 pr-8 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0F2744]/15 focus:border-[#0F2744]"
                />
                {globalSearch && (
                  <button
                    type="button"
                    onClick={() => onGlobalSearchChange('')}
                    className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                    aria-label="Clear search"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          )}
        </header>

        <main className="flex-1 p-3 sm:p-6 max-w-[1600px] w-full mx-auto min-w-0">
          {children}
        </main>

        <footer className="mt-auto border-t border-slate-200 bg-white/80 px-4 sm:px-6 pt-3.5 pb-20 lg:pb-3.5 no-print">
          <div className="max-w-[1600px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
            <div className="flex items-center gap-2">
              <img
                src={MOIL_LOGO_URL}
                alt="MOIL Limited official logo"
                className="w-5 h-5 rounded-full bg-white ring-1 ring-slate-200 object-contain shrink-0"
              />
              <span>MOIL Employee 360 · Miniratna PSU, Nagpur</span>
            </div>
            <p className="text-slate-600">
              Developed by <span className="font-semibold text-[#0F2744]">Kunal Chachane</span>
            </p>
          </div>
        </footer>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile quick navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 shadow-[0_-2px_10px_rgba(15,23,42,0.06)] safe-bottom no-print"
      >
        <div className="grid grid-cols-5 h-16">
          {bottomNavItems.map((item) => {
            const Icon = item.icon;
            const isMore = item.id === 'more';
            const active =
              !isMore &&
              (activeSection === item.id ||
                (item.id === 'employees' && activeSection === 'directory'));
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (isMore) {
                    setMobileOpen(true);
                  } else {
                    handleNavClick(item.id as NavSectionId);
                  }
                }}
                aria-current={active ? 'page' : undefined}
                className={`flex flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors cursor-pointer ${
                  active ? 'text-[#B91C1C]' : 'text-slate-500 hover:text-[#0F2744]'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <OfflineIndicator />
    </div>
  );
}

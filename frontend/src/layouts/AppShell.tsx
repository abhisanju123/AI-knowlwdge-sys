import {
  Building2,
  FileText,
  LogOut,
  Menu,
  MessageSquare,
  ScrollText,
  Settings,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { useState, type ComponentType } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useAuth, useMe } from '@/features/auth/useAuth';
import { env } from '@/config/env';
import { cn } from '@/lib/utils';

interface NavItem {
  to: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  adminOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/chat', label: 'Chat', icon: MessageSquare },
  { to: '/documents', label: 'Documents', icon: FileText },
  { to: '/users', label: 'Users', icon: Users, adminOnly: true },
  { to: '/teams', label: 'Teams', icon: Building2, adminOnly: true },
  { to: '/audit-logs', label: 'Audit logs', icon: ScrollText, adminOnly: true },
  { to: '/settings', label: 'Settings', icon: Settings },
];

/** The signed-in layout: navigation (admin pages only for admins), identity and sign out. */
export function AppShell() {
  const me = useMe();
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const isAdmin = me.user.role === 'admin';

  const nav = (
    <nav aria-label="Main" className="flex flex-1 flex-col gap-1">
      {NAV_ITEMS.filter((item) => !item.adminOnly || isAdmin).map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          onClick={() => setMenuOpen(false)}
          className={({ isActive }) =>
            cn(
              'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition-colors',
              'hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
              isActive && 'bg-sidebar-accent text-sidebar-accent-foreground font-medium',
            )
          }
        >
          <Icon className="size-4" />
          {label}
        </NavLink>
      ))}
    </nav>
  );

  const identity = (
    <div className="space-y-2 border-t pt-3">
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="text-muted-foreground">Team</span>
        <Badge variant="secondary">{me.team.slug}</Badge>
        <Badge variant={isAdmin ? 'default' : 'outline'}>{me.user.role}</Badge>
      </div>
      <Button
        variant="ghost"
        size="sm"
        className="w-full justify-start"
        onClick={() => {
          logout();
          navigate('/login', { replace: true });
        }}
      >
        <LogOut />
        Sign out
      </Button>
    </div>
  );

  return (
    <div className="bg-background text-foreground flex h-screen">
      {/* Desktop sidebar */}
      <aside className="bg-sidebar text-sidebar-foreground hidden w-60 shrink-0 flex-col gap-4 border-r p-3 md:flex">
        <div className="flex items-center gap-2 px-1 font-semibold">
          <ShieldCheck className="size-5" aria-hidden="true" />
          <span className="truncate">{env.appName}</span>
        </div>
        {nav}
        {identity}
      </aside>

      {/* Mobile menu */}
      {menuOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <button
            type="button"
            aria-label="Close menu"
            className="absolute inset-0 bg-black/40"
            onClick={() => setMenuOpen(false)}
          />
          <aside className="bg-sidebar text-sidebar-foreground absolute inset-y-0 left-0 flex w-64 flex-col gap-4 p-3 shadow-lg">
            <div className="flex items-center justify-between px-1 font-semibold">
              <span className="truncate">{env.appName}</span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Close menu"
                onClick={() => setMenuOpen(false)}
              >
                <X />
              </Button>
            </div>
            {nav}
            {identity}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 items-center gap-2 border-b px-3 md:hidden">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Open menu"
            onClick={() => setMenuOpen(true)}
          >
            <Menu />
          </Button>
          <span className="truncate text-sm font-semibold">{env.appName}</span>
        </header>
        <main className="relative min-h-0 flex-1 overflow-y-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

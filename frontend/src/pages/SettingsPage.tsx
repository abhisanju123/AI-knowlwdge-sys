import { LogOut, Monitor, Moon, Sun } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { PageContainer } from '@/components/PageContainer';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth, useMe } from '@/features/auth/useAuth';
import { SystemStatus } from '@/features/health/components/SystemStatus';
import type { ThemePreference } from '@/features/theme/ThemeProvider';
import { useTheme } from '@/features/theme/useTheme';
import { env } from '@/config/env';

const THEMES: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

export function SettingsPage() {
  const me = useMe();
  const { logout } = useAuth();
  const { preference, setPreference } = useTheme();
  const navigate = useNavigate();

  return (
    <PageContainer>
      <PageHeader title="Settings" description="Your account, appearance and the system status." />

      <Card>
        <CardHeader>
          <CardTitle>Account</CardTitle>
          <CardDescription>
            Your team and role come from your API key on the server. They cannot be changed here.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <dl className="grid gap-4 sm:grid-cols-3">
            <div>
              <dt className="text-muted-foreground text-xs">Team</dt>
              <dd className="text-sm font-medium">{me.team.slug}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground text-xs">Role</dt>
              <dd>
                <Badge variant={me.user.role === 'admin' ? 'default' : 'outline'}>
                  {me.user.role}
                </Badge>
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground text-xs">API key id</dt>
              <dd className="font-mono text-xs break-all">{me.apiKey.id}</dd>
            </div>
          </dl>
          <Button
            variant="outline"
            onClick={() => {
              logout();
              navigate('/login', { replace: true });
            }}
          >
            <LogOut />
            Sign out
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Appearance</CardTitle>
          <CardDescription>Stored in this browser only.</CardDescription>
        </CardHeader>
        <CardContent>
          <div role="radiogroup" aria-label="Theme" className="flex flex-wrap gap-2">
            {THEMES.map(({ value, label, icon: Icon }) => (
              <Button
                key={value}
                role="radio"
                aria-checked={preference === value}
                variant={preference === value ? 'default' : 'outline'}
                onClick={() => setPreference(value)}
              >
                <Icon />
                {label}
              </Button>
            ))}
          </div>
        </CardContent>
      </Card>

      <SystemStatus />

      <p className="text-muted-foreground text-xs">
        {env.appName} &middot; MCP clients connect at <code>/api/v1/mcp</code> with an API key.
      </p>
    </PageContainer>
  );
}

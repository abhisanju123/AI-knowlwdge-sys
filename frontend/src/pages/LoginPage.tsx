import { KeyRound, Loader2, ShieldCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ErrorState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/features/auth/useAuth';
import { env } from '@/config/env';
import { errorMessage } from '@/lib/api/client';

export function LoginPage() {
  const { status, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const destination =
    (location.state as { from?: string } | null)?.from?.startsWith('/') === true
      ? (location.state as { from: string }).from
      : '/chat';

  if (status === 'authenticated') return <Navigate to={destination} replace />;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const key = apiKey.trim();
    if (!key) {
      setError('Enter your API key.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await login(key);
      navigate(destination, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="bg-muted/30 flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader className="items-center text-center">
          <ShieldCheck className="size-9" aria-hidden="true" />
          <CardTitle className="text-xl">{env.appName}</CardTitle>
          <CardDescription>
            Sign in with your API key. Your team and role are set by the server.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <Label htmlFor="api-key">API key</Label>
              <Input
                id="api-key"
                type="password"
                autoComplete="off"
                autoFocus
                spellCheck={false}
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                disabled={busy}
                placeholder="ska_..."
              />
            </div>
            {error && <ErrorState title="Sign-in failed" message={error} />}
            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : <KeyRound />}
              {busy ? 'Checking...' : 'Sign in'}
            </Button>
            <p className="text-muted-foreground text-center text-xs">
              Don&apos;t have a key? Ask your administrator.
            </p>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

"use client";

import { type FormEvent, useState } from "react";
import { Copy } from "lucide-react";

import {
  type AccessTokenExpiry,
  type AccessTokenSummary,
  createAccessTokenAction,
  revokeAccessTokenAction,
} from "@/app/actions/access-tokens";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type AccessTokensManagerProps = {
  initialTokens: AccessTokenSummary[];
  loadError: string | null;
  mcpUrl: string | null;
};

const EXPIRY_OPTIONS: { label: string; value: string }[] = [
  { label: "7 days", value: "7" },
  { label: "30 days", value: "30" },
  { label: "90 days", value: "90" },
  { label: "1 year", value: "365" },
  { label: "Never", value: "never" },
];

// The API stores UTC as "YYYY-MM-DD HH:MM:SS"; the date part is enough here and
// renders the same on the server and in the browser.
function day(value: string | null) {
  return value ? value.slice(0, 10) : null;
}

async function copyToClipboard(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function AccessTokensManager({ initialTokens, loadError, mcpUrl }: AccessTokensManagerProps) {
  const [tokens, setTokens] = useState(initialTokens);
  const [name, setName] = useState("");
  const [expiry, setExpiry] = useState("90");
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(loadError);
  const [newToken, setNewToken] = useState<{ name: string; token: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setCopied(false);
    setIsCreating(true);

    try {
      const expiresInDays = (expiry === "never" ? null : Number(expiry)) as AccessTokenExpiry;
      const result = await createAccessTokenAction(name.trim(), expiresInDays);

      if (!result.ok) {
        setError(result.error);
        return;
      }

      setNewToken({ name: result.accessToken.name, token: result.token });
      setTokens((current) => [result.accessToken, ...current]);
      setName("");
    } catch {
      setError("Unable to create a token right now.");
    } finally {
      setIsCreating(false);
    }
  }

  async function handleRevoke(token: AccessTokenSummary) {
    if (!window.confirm(`Revoke "${token.name}"? Anything using it will stop working.`)) return;

    setError(null);
    setRevokingId(token.id);
    try {
      const result = await revokeAccessTokenAction(token.id);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setTokens((current) => current.filter((t) => t.id !== token.id));
    } catch {
      setError("Unable to revoke the token right now.");
    } finally {
      setRevokingId(null);
    }
  }

  const claudeCodeCommand = newToken
    ? `claude mcp add --transport http wishlist ${mcpUrl ?? "<mcp-url>"} --header "Authorization: Bearer ${newToken.token}"`
    : null;

  return (
    <div className="space-y-6">
      <form onSubmit={handleCreate} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="token-name">Name</Label>
          <Input
            id="token-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. Claude Desktop on my laptop"
            maxLength={100}
            required
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="token-expiry">Expires after</Label>
          <select
            id="token-expiry"
            value={expiry}
            onChange={(event) => setExpiry(event.target.value)}
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
          >
            {EXPIRY_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <Button type="submit" className="w-full" disabled={isCreating || !name.trim()}>
          {isCreating ? "Creating..." : "Create token"}
        </Button>
      </form>

      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {newToken ? (
        <div className="space-y-3 rounded-lg border border-emerald-300 bg-emerald-50/60 p-4 dark:border-emerald-800 dark:bg-emerald-950/30">
          <p className="text-sm font-semibold">
            Copy your new token for &quot;{newToken.name}&quot; now. You won&apos;t be able to see it again.
          </p>
          <div className="flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2">
            <code className="min-w-0 flex-1 truncate text-xs" title={newToken.token}>
              {newToken.token}
            </code>
            <button
              type="button"
              onClick={async () => setCopied(await copyToClipboard(newToken.token))}
              className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label="Copy token"
              title="Copy token"
            >
              <Copy className="size-4" />
            </button>
          </div>
          {copied ? <p className="text-xs text-emerald-700 dark:text-emerald-400">Copied.</p> : null}
          <div className="space-y-1 text-xs text-muted-foreground">
            <p>
              Send it as the header <code>Authorization: Bearer &lt;token&gt;</code>. For example, in Claude
              Code:
            </p>
            <code className="block break-all rounded-md bg-muted px-2 py-1">{claudeCodeCommand}</code>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => setNewToken(null)}>
            Done
          </Button>
        </div>
      ) : null}

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Your tokens</h3>
        {tokens.length === 0 ? (
          <p className="text-sm text-muted-foreground">You have no access tokens.</p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {tokens.map((token) => (
              <li key={token.id} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{token.name}</p>
                  <p className="text-xs text-muted-foreground">
                    <code>{token.prefix}…</code> · created {day(token.created_at)} ·{" "}
                    {token.expires_at ? `expires ${day(token.expires_at)}` : "never expires"} ·{" "}
                    {token.last_used_at ? `last used ${day(token.last_used_at)}` : "never used"}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={revokingId === token.id}
                  onClick={() => handleRevoke(token)}
                >
                  {revokingId === token.id ? "Revoking..." : "Revoke"}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

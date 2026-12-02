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
import { CLIENT_LABELS, type ClientKind, clientSetupSnippet } from "@/lib/mcp-client-setup";
import { cn } from "@/lib/utils";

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
  const [client, setClient] = useState<ClientKind>("claude-desktop");
  const [snippetCopied, setSnippetCopied] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setCopied(false);
    setSnippetCopied(false);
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

  const targetUrl = mcpUrl ?? "<mcp-url>";
  const snippet = newToken ? clientSetupSnippet(client, targetUrl, newToken.token) : null;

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
          <div className="space-y-2 text-xs text-muted-foreground">
            <p>
              Clients send it as the header <code>Authorization: Bearer &lt;token&gt;</code>. Ready-made setup for:
            </p>
            <div
              role="tablist"
              aria-label="Set up a client"
              className="inline-flex rounded-md border border-border bg-background p-0.5"
            >
              {(Object.keys(CLIENT_LABELS) as ClientKind[]).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  role="tab"
                  aria-selected={client === kind}
                  onClick={() => {
                    setClient(kind);
                    setSnippetCopied(false);
                  }}
                  className={cn(
                    "rounded px-2 py-1 text-xs font-medium",
                    client === kind ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {CLIENT_LABELS[kind]}
                </button>
              ))}
            </div>

            {client === "claude-desktop" ? (
              <p>
                In Claude Desktop, open <strong>Settings → Developer → Edit Config</strong>. If the file is empty,
                paste this as it is; otherwise add the <code>&quot;wishlist&quot;</code> entry to its{" "}
                <code>mcpServers</code>. Then quit Claude Desktop completely and start it again. Needs Node.js 18 or
                newer on this computer.
              </p>
            ) : (
              <p>Run this in a terminal:</p>
            )}

            <div className="relative">
              <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted px-2 py-1 pr-8 text-foreground">
                {snippet}
              </pre>
              <button
                type="button"
                onClick={async () => setSnippetCopied(snippet ? await copyToClipboard(snippet) : false)}
                className="absolute top-1 right-1 rounded-md p-1 text-muted-foreground hover:bg-background hover:text-foreground"
                aria-label={`Copy ${CLIENT_LABELS[client]} setup`}
                title={`Copy ${CLIENT_LABELS[client]} setup`}
              >
                <Copy className="size-4" />
              </button>
            </div>
            {snippetCopied ? <p className="text-emerald-700 dark:text-emerald-400">Copied.</p> : null}

            {mcpUrl ? null : (
              <p>
                Replace <code>&lt;mcp-url&gt;</code> with the service&apos;s address, for example{" "}
                <code>http://localhost:3100/mcp</code> through an SSH tunnel to the server.
              </p>
            )}
            {client === "claude-desktop" ? (
              <p>
                With a public HTTPS address you can instead use <strong>Settings → Connectors → Add custom
                connector</strong>, with the request header <code>Authorization</code> set to{" "}
                <code>Bearer</code> followed by a space and your token.
              </p>
            ) : null}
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

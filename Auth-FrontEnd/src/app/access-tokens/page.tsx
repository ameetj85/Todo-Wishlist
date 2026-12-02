import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { listAccessTokensAction } from "@/app/actions/access-tokens";
import { AccessTokensManager } from "@/components/access-tokens-manager";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getSessionData } from "@/lib/session";

export const metadata: Metadata = {
  title: "Access Tokens",
};

export default async function AccessTokensPage() {
  const session = await getSessionData();

  if (!session.isAuthenticated) {
    redirect("/login?next=/access-tokens");
  }

  const result = await listAccessTokensAction();
  // Optional: the public MCP address, so the page can show a ready-to-paste command.
  const mcpUrl = process.env.MCP_PUBLIC_URL?.trim() || null;

  return (
    <main className="mx-auto w-full max-w-2xl px-6 py-12">
      <Card className="w-full border-border shadow-sm">
        <CardHeader>
          <CardTitle>Access Tokens</CardTitle>
          <CardDescription className="text-muted-foreground">
            Tokens let AI assistants such as Claude read and update your wishlist and todos
            without your password. A token can&apos;t change your password or manage your
            account. Changing or resetting your password revokes all of them.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AccessTokensManager
            initialTokens={result.ok ? result.tokens : []}
            loadError={result.ok ? null : result.error}
            mcpUrl={mcpUrl}
          />
        </CardContent>
      </Card>
    </main>
  );
}

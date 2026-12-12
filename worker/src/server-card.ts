export const SERVER_CARD_SCHEMA = "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json";

export function buildServerCard({
  origin,
  name,
  title,
  description,
  version = "1.0.0",
}: {
  origin: string;
  name: string;
  title: string;
  description: string;
  version?: string;
}): Record<string, unknown> {
  return {
    $schema: SERVER_CARD_SCHEMA,
    name,
    title,
    description,
    version,
    remotes: [{ type: "streamable-http", url: `${origin}/mcp` }],
  };
}

export function buildAiCatalog(origin: string, slug: string): Record<string, unknown> {
  const host = (() => {
    try {
      return new URL(origin).hostname;
    } catch {
      return "calendriel.example.org";
    }
  })();
  return {
    specVersion: "0.9",
    entries: [
      {
        identifier: `urn:air:${host}:mcp:${slug}`,
        type: "application/mcp-server-card+json",
        url: `${origin}/mcp/server-card`,
      },
    ],
  };
}

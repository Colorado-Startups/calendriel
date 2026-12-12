#!/usr/bin/env node
/**
 * Package Calendriel's portable Agent Plugin files into an OpenAI Platform
 * submission ZIP with explicit `extensions.com.openai.auth.type: "none"`.
 *
 * Root `mcp.json` stays strictly valid against agent-plugins.org 1.0.0 schema
 * (which sets `additionalProperties: false` on streamableHttpServer), while the
 * OpenAI submission ZIP injects `extensions.com.openai.auth` required by OpenAI.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

interface McpConfig {
  $schema?: string;
  mcpServers: Record<string, Record<string, unknown>>;
}

function parseOutArg(argv: readonly string[]): string {
  const idx = argv.indexOf("--out");
  if (idx !== -1 && argv[idx + 1]) {
    return path.resolve(argv[idx + 1]!);
  }
  return path.join(REPO_ROOT, "dist", "calendriel-openai-plugin.zip");
}

function main(): void {
  const outZip = parseOutArg(process.argv.slice(2));
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), "calendriel-openai-plugin-"));

  try {
    fs.mkdirSync(path.join(stage, "skills", "calendriel"), { recursive: true });
    fs.mkdirSync(path.join(stage, "assets"), { recursive: true });

    fs.copyFileSync(path.join(REPO_ROOT, "plugin.json"), path.join(stage, "plugin.json"));
    fs.copyFileSync(
      path.join(REPO_ROOT, "skills", "calendriel", "SKILL.md"),
      path.join(stage, "skills", "calendriel", "SKILL.md"),
    );
    fs.copyFileSync(path.join(REPO_ROOT, "assets", "icon-48.png"), path.join(stage, "assets", "icon-48.png"));
    fs.copyFileSync(path.join(REPO_ROOT, "assets", "icon-256.png"), path.join(stage, "assets", "icon-256.png"));

    const baseMcp = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "mcp.json"), "utf8")) as McpConfig;
    const calendrielEntry = baseMcp.mcpServers.calendriel;
    if (!calendrielEntry) {
      throw new Error("mcp.json missing mcpServers.calendriel");
    }
    const openAiMcp: McpConfig = {
      ...baseMcp,
      mcpServers: {
        ...baseMcp.mcpServers,
        calendriel: {
          ...calendrielEntry,
          extensions: {
            "com.openai": {
              auth: {
                type: "none",
              },
            },
          },
        },
      },
    };
    fs.writeFileSync(path.join(stage, "mcp.json"), `${JSON.stringify(openAiMcp, null, 2)}\n`, "utf8");

    fs.mkdirSync(path.dirname(outZip), { recursive: true });
    if (fs.existsSync(outZip)) {
      fs.unlinkSync(outZip);
    }

    execFileSync(
      "zip",
      [
        "-r",
        outZip,
        "plugin.json",
        "mcp.json",
        "skills/calendriel/SKILL.md",
        "assets/icon-256.png",
        "assets/icon-48.png",
      ],
      { cwd: stage, stdio: "inherit" },
    );
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

main();

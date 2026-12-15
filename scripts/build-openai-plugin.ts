#!/usr/bin/env node
/**
 * Package Calendriel's portable Agent Plugin files into an OpenAI Platform
 * submission ZIP with explicit `extensions.com.openai` metadata.
 *
 * Root `plugin.json` and `mcp.json` remain strictly portable against the
 * agent-plugins.org 1.0.0 schemas, while this packager injects the OpenAI
 * interface links (including a publisher-approved `--terms-url`) and explicit
 * anonymous MCP auth mode required for OpenAI public submission.
 */
import { buildZip } from "@colorado-startups/character-kit/pack";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

interface PluginConfig {
  $schema?: string;
  [key: string]: unknown;
}

interface McpConfig {
  $schema?: string;
  mcpServers: Record<string, Record<string, unknown>>;
}

interface CliOptions {
  outZip: string;
  termsUrl: string;
}

function readFlagValue(argv: readonly string[], flag: string): string | undefined {
  const idx = argv.indexOf(flag);
  if (idx === -1) return undefined;
  const val = argv[idx + 1];
  if (!val || val.startsWith("-")) {
    throw new Error(`Missing value after ${flag}`);
  }
  return val;
}

function parseCli(argv: readonly string[]): CliOptions {
  const rawOut = readFlagValue(argv, "--out");
  const resolvedOut = rawOut ? path.resolve(rawOut) : path.join(REPO_ROOT, "dist", "calendriel-openai-plugin.zip");
  const outZip = /\.zip$/i.test(resolvedOut) ? resolvedOut : `${resolvedOut}.zip`;

  const termsUrl = readFlagValue(argv, "--terms-url");
  if (!termsUrl || !/^https:\/\/\S+$/i.test(termsUrl)) {
    throw new Error("Pass a valid public HTTPS URL via --terms-url <https://...>");
  }

  return { outZip, termsUrl };
}

function main(): void {
  const { outZip, termsUrl } = parseCli(process.argv.slice(2));
  const basePlugin = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "plugin.json"), "utf8")) as PluginConfig;
  const openAiPlugin: PluginConfig = {
      ...basePlugin,
      extensions: {
        "com.openai": {
          interface: {
            displayName: "Calendriel",
            shortDescription: "Local AI event calendar MCP",
            longDescription:
              "Calendriel is an open-source AI agent run by Colorado Startups. Search public startup and tech events, filter regional chapters, inspect event details, and generate Google, Apple, or Microsoft calendar subscribe links over read-only remote MCP. Always verify event details directly before attending; Calendriel never submits forms or registers attendees.",
            developerName: "Colorado Startups",
            category: "Productivity",
            capabilities: ["Interactive"],
            websiteURL: "https://coloradostartups.org/calendriel-app/",
            supportURL: "https://coloradostartups.org/contact/",
            privacyPolicyURL: "https://coloradostartups.org/privacy/",
            termsOfServiceURL: termsUrl,
            defaultPrompt: ["What startup events are happening this week in Colorado?"],
            composerIcon: "./assets/icon-48.png",
            logo: "./assets/icon-256.png",
            brandColor: "#002868",
          },
        },
    },
  };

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

  fs.mkdirSync(path.dirname(outZip), { recursive: true });
  if (fs.existsSync(outZip)) {
    fs.unlinkSync(outZip);
  }

  const zipBytes = buildZip([
    { path: "plugin.json", content: `${JSON.stringify(openAiPlugin, null, 2)}\n` },
    { path: "mcp.json", content: `${JSON.stringify(openAiMcp, null, 2)}\n` },
    {
      path: "skills/calendriel/SKILL.md",
      content: fs.readFileSync(path.join(REPO_ROOT, "skills", "calendriel", "SKILL.md")),
    },
    {
      path: "assets/icon-256.png",
      content: fs.readFileSync(path.join(REPO_ROOT, "assets", "icon-256.png")),
    },
    {
      path: "assets/icon-48.png",
      content: fs.readFileSync(path.join(REPO_ROOT, "assets", "icon-48.png")),
    },
  ]);
  fs.writeFileSync(outZip, zipBytes);
}

main();

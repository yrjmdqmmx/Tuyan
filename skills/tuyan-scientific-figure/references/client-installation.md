# Client installation

The canonical standalone skill source is `https://github.com/yrjmdqmmx/Tuyan-Skill`, with the installable directory at `tuyan-scientific-figure/`. The remote MCP endpoint is anonymous Streamable HTTP at `https://tuyansci.cn/mcp`; it needs no token or login. The MCP source is maintained separately at `https://github.com/yrjmdqmmx/Tuyan-MCP`.

Existing installations can keep their Skill files and update the URL of their existing `tuyan` MCP entry to `https://tuyansci.cn/mcp`. Restart the client or reconnect the server, then read `tuyan://manifest` to verify the connection.

## Agent-assisted setup

The published index is `https://tuyansci.cn/.well-known/skills/index.json`. Its manifest lists the complete files and their SHA-256 hashes, knowledge version/hash, taxonomy version and journal version. Verify all files after installation; do not update only SKILL.md or keep an older offline snapshot/runtime.

The stable installation guide is:
`https://tuyansci.cn/.well-known/skills/tuyan-scientific-figure/references/client-installation.md`.
If the site is unreachable, read the installation reference in the canonical standalone Skill repository above.

1. Inspect the current client, version, available tools, network access, and project/user configuration scope. Check its installed CLI help or current official documentation before using a client-specific command. Do not assume every Agent supports Skills or remote MCP.
2. Choose the supported path: Skill for local scientific-figure workflows; anonymous Streamable HTTP MCP for public templates, rules, schemas, and knowledge versions; or both. If only Skill is available, it includes an offline knowledge snapshot. Preserve existing installations and unrelated configuration; explain any client permissions or restart needed.
3. Install the complete Skill directory, including referenced files, into a directory the client actually discovers. The published file manifest is `https://tuyansci.cn/.well-known/skills/index.json`. Configure MCP separately at `https://tuyansci.cn/mcp`; do not clone its server just to use the hosted endpoint.
4. Verify without generating images: confirm native Skill discovery, then use the client's MCP discovery to list tools/resources. The only tool is `tuyan.get_workflow_bundle`; a listed `tuyan://` resource can be read as the acceptance check. If testing the tool, use only the enum fields shown in `SKILL.md` and `operation: "evaluate"`. Never send research content, free-text prompts, images, or credentials to this MCP.
5. Report configuration and verification separately. A copied prompt, copied files, or saved MCP URL alone does not establish a working connection. Name the discovered Skill/tool/resource, the check actually performed, any errors or unverified steps, and how the user can invoke the capability. If the client cannot verify its new configuration until restart, say so.

Skill installation and public MCP access need no Tuyan account, OAuth approval, API key, or paid-model call. Users may need to approve local installation, enable a client tool, restart their Agent, or configure their Agent's own renderer. This MCP does not log into the Web workbench or create cloud generation jobs. Image generation uses the Agent's own tools and may require that tool's authorization and credits; without a renderer the Skill can stop at FigureSpec. PaperBananaBench retrieval is optional and requires explicit user consent before downloading the dataset. Do not use generation or dataset download as an installation smoke test.

## Updating an existing installation

Back up the existing Skill directory first. Copy the complete published file set, preserving unrelated skills and MCP/client configuration. Compare each published file hash and the offline snapshot manifest with the online `tuyan://manifest`. An installed older version must not label new online knowledge with its bundled version. New local work uses FigureSpec/CritiqueRecord/OutputBundle v2; v1 resources remain available to read historical work. Journal rules and original source wording are versioned; upgrading the Skill does not upgrade a saved journal selection automatically. Start a new Agent task if its Skill or MCP discovery is cached.

Offline helpers require Node.js 24 or later and are self-contained; no npm install, dataset download or model call is needed. Verify the generated runtime can import, compare its manifest to `references/offline-snapshot.v1.json`, and read a workflow or journal resource. Native discovery and actual local renderer availability are separate checks.

## One-line setup

Run the command for your client from the intended project. The [Skills CLI](https://github.com/vercel-labs/skills) uses project scope by default. Review the destination and back up existing files first. The `-y` flag accepts defaults. For clients without automatic discovery, copy the whole Skill directory into a supported location.

## Codex

```bash
npx skills add yrjmdqmmx/Tuyan-Skill --skill tuyan-scientific-figure -y && codex mcp add tuyan --url https://tuyansci.cn/mcp
```

For a manual install, use an existing offline checkout or clone once while connected. Skip the [MCP registration](https://developers.openai.com/codex/cli/reference/) below if already configured.

```bash
git clone --depth 1 https://github.com/yrjmdqmmx/Tuyan-Skill.git
mkdir -p ~/.agents/skills
cp -R Tuyan-Skill/tuyan-scientific-figure ~/.agents/skills/tuyan-scientific-figure
```

Configure the MCP separately; cloning the MCP source repository is not required for the hosted endpoint:

```bash
codex mcp add tuyan --url https://tuyansci.cn/mcp
codex mcp list
```

For a workspace-scoped install, copy the directory to `.agents/skills/tuyan-scientific-figure` instead. Start a new task if a newly copied skill does not appear. Invoke it explicitly as `$tuyan-scientific-figure` for acceptance.

## Claude Code

```bash
npx skills add yrjmdqmmx/Tuyan-Skill --skill tuyan-scientific-figure -y && claude mcp add --transport http tuyan https://tuyansci.cn/mcp
```

For manual discovery copy the folder to `~/.claude/skills/tuyan-scientific-figure`. Verify the [HTTP server](https://code.claude.com/docs/en/mcp) in the intended project.

## OpenCode

```bash
npx skills add yrjmdqmmx/Tuyan-Skill --skill tuyan-scientific-figure -y
```

Merge this [remote server entry](https://opencode.ai/docs/mcp-servers/) into `~/.config/opencode/opencode.json`. Preserve any other servers.

```json
{"mcp":{"tuyan":{"type":"remote","url":"https://tuyansci.cn/mcp","enabled":true}}}
```

## Antigravity

```bash
npx skills add yrjmdqmmx/Tuyan-Skill --skill tuyan-scientific-figure -y
```

Check workspace Skill discovery. For a user-wide setup, copy the directory to `~/.agents/skills/tuyan-scientific-figure` if your version reads that location. Add `https://tuyansci.cn/mcp` separately where remote Streamable HTTP is supported.

## DeepSeek Harness / generic Agent Skills

```bash
npx skills add yrjmdqmmx/Tuyan-Skill --skill tuyan-scientific-figure -y
```

Use this command with an Agent Skills-compatible host. Alternatively, install the complete directory from `https://tuyansci.cn/.well-known/skills/index.json` and configure `https://tuyansci.cn/mcp` in a Streamable HTTP client. Verify discovery in your specific harness.

## OpenClaw

From a checkout of the standalone Skill repository:

```bash
openclaw skills install ./tuyan-scientific-figure --as tuyan-scientific-figure && openclaw mcp add tuyan --url https://tuyansci.cn/mcp --transport streamable-http --include 'tuyan.get_workflow_bundle'
openclaw mcp probe tuyan --json
```

OpenClaw also discovers `<workspace>/skills`, so the installable directory can be copied directly into that layout.

## Hermes Agent

After the public well-known files are deployed:

```bash
hermes skills search https://tuyansci.cn --source well-known
hermes skills install well-known:https://tuyansci.cn/.well-known/skills/tuyan-scientific-figure && hermes mcp add tuyan --url https://tuyansci.cn/mcp
hermes mcp test tuyan
```

Alternatively, Hermes accepts a direct public `SKILL.md` URL and downloads explicitly referenced support files.

## Acceptance boundary

Codex was the first release's end-to-end acceptance client. Skill v2 checks cover the offline Node.js helpers, snapshot parity and the local MCP transport. The new installation commands have not been end-to-end validated in native clients. Claude Code, OpenCode, Antigravity, DeepSeek Harness, OpenClaw and Hermes are setup examples for compatible versions. Confirm both native discovery and a read-only resource read before reporting success.

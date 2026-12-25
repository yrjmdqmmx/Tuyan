import { publicSiteOrigin } from './siteEdition.js';
// Stable, machine-readable document published by publish-agent-skills.mjs.
export const AGENT_INSTALLATION_URL = publicSiteOrigin + '/.well-known/skills/tuyan-scientific-figure/references/client-installation.md';
export const AGENT_SKILL_URL = 'https://github.com/yrjmdqmmx/Tuyan-Skill';
export const AGENT_MCP_URL = 'https://github.com/yrjmdqmmx/Tuyan-MCP';

export const AGENT_CONNECTION_PROMPT = `请帮我接入图研 Tuyan：读取 ${AGENT_INSTALLATION_URL}，配置适用的 Skill / MCP，仅做只读验证，并说明可用能力和使用方法。`;

const install = 'npx skills add yrjmdqmmx/Tuyan-Skill --skill tuyan-scientific-figure -y';
export const AGENT_SETUP_COMMANDS = Object.freeze({
  Codex: install + ' && codex mcp add tuyan --url ' + publicSiteOrigin + '/mcp',
  'Claude Code': install + ' && claude mcp add --transport http tuyan ' + publicSiteOrigin + '/mcp',
  OpenCode: install,
  Antigravity: install,
  'DeepSeek Harness': install,
});

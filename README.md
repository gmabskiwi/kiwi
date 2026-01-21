# IdeaRalph MCP Server Installation

This repository documents the installation of the IdeaRalph MCP server with spawner functionality.

## Installation Details

**Installed:** January 21, 2026
**Version:** 2.2.0
**Location:** `/root/.idearalph/mcp-server/`

## What is IdeaRalph?

IdeaRalph is an AI-powered MCP server for Claude that provides:
- Startup idea generation
- Idea validation
- PRD (Product Requirements Document) generation
- Spawner functionality for loading various skills

## Spawner Features

The spawner includes access to various specialized skills such as:
- UX Design (user flows, IA, wireframes)
- UI Design (visual hierarchy, components, design tokens)
- Tailwind CSS UI (implementation patterns)
- Copywriting (headlines, CTAs, microcopy)
- Landing Page Design (conversion patterns, CRO)
- Security hardening
- GDPR/Privacy compliance
- Disaster recovery
- Integration testing
- Accessibility audits
- Performance profiling
- SEO optimization
- Growth strategies

## MCP Tools Available

The server provides the following MCP tools:
- `mcp__spawner__spawner_load` - Load specific skills
- `mcp__spawner__spawner_skills` - Search and manage skills
- `mcp__spawner__spawner_orchestrate` - Orchestrate multiple skills

## Installation Command

```bash
npx github:vibeforge1111/vibeship-idearalph install --with-spawner
```

## Manual MCP Configuration (if needed)

To manually register the MCP server with Claude Code:

```bash
claude mcp add idearalph -- node "/root/.idearalph/mcp-server/dist/index.js"
```

## Usage Examples

1. Load a SvelteKit skill: `spawner_load({ skill_id: "sveltekit" })`
2. Load Tailwind UI skill: `spawner_load({ skill_id: "tailwind-ui" })`
3. Search for SEO skills: `spawner_skills({ action: "search", query: "SEO" })`
4. Get UX Design skill: `spawner_skills({ action: "get", name: "UX Design" })`

# Skills Library

This directory contains comprehensive skill documentation for various domains including design, development, security, and operations.

## Available Skills

### Design
- **UX Design** ([ux-design.md](./ux-design.md)) - User flows, information architecture, wireframes, prototyping
- **UI Design** - Visual hierarchy, components, design tokens
- **Tailwind CSS UI** - Implementation patterns using Tailwind CSS
- **Landing Page Design** - Conversion patterns and CRO

### Content & Marketing
- **Copywriting** - Headlines, CTAs, microcopy
- **SEO Optimization** - Search engine optimization strategies
- **Growth Strategies** - Product growth and marketing strategies

### Security & Compliance
- **Security Hardening** - Security best practices and hardening techniques
- **GDPR/Privacy Compliance** - Privacy compliance and GDPR requirements

### Operations & Quality
- **Disaster Recovery** - Disaster recovery planning and implementation
- **Integration Testing** - Integration testing strategies
- **Accessibility Audits** - Accessibility auditing and compliance
- **Performance Profiling** - Performance analysis and optimization

## How to Use

### Getting a Skill

To retrieve information about a specific skill:

1. **Direct Access**: Open the markdown file for the skill (e.g., `ux-design.md`)
2. **Programmatic Access**: Use the `skills-index.json` file to find skill metadata

### Skills Index

The `skills-index.json` file contains structured metadata for all skills including:
- Skill ID and name
- Description
- Category and tags
- Related skills
- Keywords for searching
- Available deliverables
- Recommended tools

### Example Usage

```javascript
// Load skills index
const skillsIndex = require('./skills-index.json');

// Get UX Design skill
const uxDesign = skillsIndex.skills.find(s => s.name === 'UX Design');
console.log(uxDesign);

// Search by keyword
const searchResults = skillsIndex.skills.filter(s =>
  s.keywords.some(k => k.includes('design'))
);
```

### API Interface

For use with the IdeaRalph MCP spawner:

```javascript
// Get a skill
spawner_skills({ action: "get", name: "UX Design" })

// Search for skills
spawner_skills({ action: "search", query: "design" })

// List all skills
spawner_skills({ action: "list" })
```

## Skill Document Structure

Each skill document follows this structure:

1. **Overview** - What the skill is about
2. **Core Competencies** - Key areas of knowledge
3. **Tools & Software** - Recommended tools
4. **Design/Development Process** - Step-by-step workflows
5. **Deliverables** - What you create with this skill
6. **Best Practices** - Do's and don'ts
7. **Metrics & KPIs** - How to measure success
8. **Learning Resources** - Books, courses, communities

## Contributing

To add a new skill:

1. Create a markdown file in this directory (e.g., `new-skill.md`)
2. Follow the existing structure and format
3. Add an entry to `skills-index.json` with appropriate metadata
4. Update this README with the new skill

## Related

See the main [README.md](../README.md) for information about the IdeaRalph MCP server installation.

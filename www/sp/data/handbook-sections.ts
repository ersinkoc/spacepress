export interface HandbookSection {
  id: string;
  num: string;
  title: string;
  desc: string;
}

export const handbookSections: HandbookSection[] = [
  { id: "mental-model", num: "01", title: "Project files", desc: "Find the config, content, routes and generated files in an editorial app." },
  { id: "compiler", num: "02", title: "Compiler output", desc: "Compile a collection and a table. Inspect the PHP, SQL and types." },
  { id: "data-modeling", num: "03", title: "Storage and migrations", desc: "Add a field and a compound index to an existing table." },
  { id: "queries-access", num: "04", title: "Queries and access", desc: "Filter drafts by role and restrict a field to editors." },
  { id: "hooks", num: "05", title: "Hooks and transactions", desc: "Run code when a record changes or WordPress calls a hook." },
  { id: "actions-jobs-routes", num: "06", title: "Mutations, jobs, files, and routes", desc: "Handle a write, queue work and accept HTTP requests." },
  { id: "pages-islands", num: "07", title: "Pages and interactive components", desc: "Render TSX in PHP and attach client behavior to a component." },
  { id: "clients-astro", num: "08", title: "Typed clients and Astro", desc: "Read WordPress data from a separate frontend." },
  { id: "woocommerce", num: "09", title: "WooCommerce stores", desc: "Connect products and checkout to WooCommerce." },
  { id: "react-email", num: "10", title: "Email templates", desc: "Render and send email from server code." },
  { id: "admin-plugins", num: "11", title: "Admin screens and plugins", desc: "Extend the WordPress dashboard and install plugins." },
  { id: "markdown-sync", num: "12", title: "Markdown sync", desc: "Track edits made in WordPress and in Git." },
  { id: "mcp-agents", num: "13", title: "Agents and WordPress Abilities", desc: "Inspect a project with MCP and control which operations agents can discover." },
  { id: "deploy-cli", num: "14", title: "Build and deployment", desc: "Check the project, build plugins and choose a host." },
];

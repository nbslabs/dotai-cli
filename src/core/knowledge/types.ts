export interface KnowledgeConfig {
  enabled: boolean
  scanDepth?: number           // legacy — kept optional for backward compat
  excludePatterns?: string[]   // legacy — kept optional for backward compat
  autoUpdateOnCommit?: boolean // legacy — kept optional for backward compat
  mcpPort?: number             // if set, serve MCP on this port (else stdio)
}

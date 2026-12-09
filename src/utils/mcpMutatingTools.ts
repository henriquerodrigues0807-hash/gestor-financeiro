// Lista unica de ferramentas MCP que GRAVAM no banco do usuario.
//
// Existe um ponto so porque o mesmo conjunto estava escrito em tres lugares
// (server.ts, McpView.tsx e o teste de mesa) e a lista do servidor era a fonte
// da verdade. Aqui servidor e interface usam o mesmo alvo: qualquer ferramenta
// desta lista exige confirmação explícita na tela antes de rodar.
import { getMcpToolDefinitions } from './deskcommIntegration';

export const MCP_MUTATING_TOOLS = new Set<string>([
  'create_account',
  'create_category',
  'create_transaction',
  'transfer_between_accounts',
  'create_installment_purchase',
  'delete_transaction',
  'create_payable',
  'pay_payable',
  'create_budget',
  'create_goal',
  'contribute_goal',
]);

export function mcpToolGrava(toolName?: string | null): boolean {
  return Boolean(toolName) && MCP_MUTATING_TOOLS.has(String(toolName));
}

/** Nomes de ferramenta declaradas no registry que estao marcadas como gravadoras. */
export function ferramentasGravadorasForaDoRegistry(): string[] {
  const nomes = new Set(getMcpToolDefinitions().map(t => t.name));
  return [...MCP_MUTATING_TOOLS].filter(nome => !nomes.has(nome));
}

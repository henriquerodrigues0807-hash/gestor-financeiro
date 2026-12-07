# PRD v2.6 — Gestor Financeiro Pessoal

**Documento de Especificação de Produto, Arquitetura e Engenharia de Software**  
**Versão:** 2.6 (Revisão sobre a v2.5 com Critérios de Aceite Verificáveis e Adoção de Centavos Inteiros)  
**Data:** 29 de Outubro de 2026  
**Status:** Em Produção / Vigente  
**Autor:** Engenharia de Software & Produto  
**Arquivo de Especificação:** `projeto.md`

---

## 1. Resumo das Mudanças (v2.5 → v2.6)

| Seção | Mudança Principal |
| :--- | :--- |
| **3 (Modelo de Dados)** | Valores expressos em centavos inteiros (`amount_cents`, `initial_balance_cents`); campos universais de sincronização (`deleted_at`, `version`); suporte a transferências (`type: 'transferencia'`, `destination_account_id`); separação estrita de data de competência (`transaction_date`) e compensação (`effective_date`); fingerprints de importação (`import_fingerprint`); grupos de recorrência (`recurrence_group_id`, `recurrence_end_date`); campos de transição de senha (`password_algo`). |
| **4.3 (Importação)** | Parser `parseAnyCurrency` corrigido e formalizado; casos de teste canônicos obrigatórios; detecção inteligente de duplicatas por fingerprint; remoção de falsos positivos ("total" e "item"); regras para formatos de data brasileiros; gravação atômica em lote e funcionalidade "Desfazer importação". |
| **5.1 (Regra Monetária)** | Centavos inteiros no lugar de ponto flutuante em operações de soma e subtração; regras de arredondamento de parcelas (resto atribuído à primeira parcela); limite máximo de segurança `Number.MAX_SAFE_INTEGER`. |
| **5.2 (Impacto no Saldo)** | Saldo calculado estritamente a partir de `initial_balance_date`, considerando `effective_date`, apenas transações com `status: 'realizado'` e com `deleted_at: null`. |
| **5.3 (Sincronização & Resiliência)** | Adoção de lápides (*tombstones*) para exclusões lógicas; resolução de conflitos determinística (`updated_at` > `version` > servidor); sincronização do relógio com o servidor; integridade referencial; escrita atômica com arquivo temporário + `fsync` + `rename`. |
| **5.4 (Transferências)** | Regra de negócio para transferências entre contas: débito na origem, crédito no destino, sem alterar receitas/despesas do mês nem saldo total consolidado. |
| **5.5 (Competência vs. Compensação)** | Competência (`transaction_date`) para filtros temporais, relatórios e KPIs; compensação (`effective_date`) para saldo bancário real. |
| **5.6 (Recorrência)** | Ajuste de dias inexistentes no mês (ex: dia 31 em abril vira 30); idempotência estrita na replicação por `recurrence_group_id`. |
| **5.7 (Estorno de Liquidação)** | Ação "Desfazer pagamento" com tombstone na transação vinculada, retorno da conta para pendente e limpeza de vínculos de forma atômica. |
| **9 (Critérios de Aceite)** | Matriz formal de critérios de aceite verificáveis por testes automatizados (A) e manuais (M) para todos os módulos. |
| **10 (Plano de Migração)** | Roteiro de transição segura v2.5 → v2.6 sem perda de dados. |

---

## 2. Visão Geral do Produto e Arquitetura

### 2.1 Visão Executiva
O **Gestor Financeiro Pessoal** é uma aplicação web full-stack, de alta performance e extrema confiabilidade, desenvolvida para fornecer controle financeiro total, intuitivo e com tolerância zero a perda de dados para usuários e famílias.

### 2.2 Stack Tecnológica
- **Frontend:** React 19 (`react` ^19.0.1, `react-dom` ^19.0.1) funcional com hooks tipados.
- **Linguagem:** TypeScript 7.0+ com checagem estrita (`strict: true`).
- **Build & Dev:** Vite 8.3+ com HMR rápido e compilação otimizada.
- **Estilização:** Tailwind CSS v4 (`@tailwindcss/vite`, `@import "tailwindcss";`) com paleta profissional *Dark Mode* (`#080C10`, `#0B0F15`, acentos verde-lima `#a3e635` e esmeralda `#10B981`).
- **Iconografia:** `lucide-react`.
- **Planilhas:** SheetJS (`xlsx`) configurado para leitura bruta de células com preservação de formatações decimais brasileiras.
- **Backend:** Node.js v22 com Express 4.21+ e execução em tempo real via `tsx`.
- **Persistência em Disco:** Motor baseado em JSON estruturado com escrita atômica (`fs.rename` + `fsync`), verificação de integridade e espelho de backup (`data/financial_db.json` e `data/financial_db.backup.json`).
- **Persistência Dupla no Cliente:** `localStorage` para pintura síncrona instantânea + `IndexedDB` (`GestorFinanceiroLocalDB`) para retenção assíncrona profunda e estruturada, imune a limites rígidos de 5MB.

---

## 3. Seção 3 Revisada: Modelo de Dados

### 3.1 Campos Comuns a Todas as Entidades Sincronizáveis
Toda entidade no sistema possui os seguintes campos de controle:
- `id`: UUID v4 gerado no cliente.
- `user_id`: UUID do proprietário do registro.
- `created_at`: ISO 8601 em UTC.
- `updated_at`: ISO 8601 em UTC.
- `deleted_at`: ISO 8601 em UTC ou `null`. Quando preenchido, o registro é uma lápide (*tombstone*): continua existindo para fins de sincronização, mas não aparece na interface nem entra em cálculos.
- `version`: Inteiro incrementado a cada alteração, utilizado como critério de desempate quando `updated_at` for idêntico.

### 3.2 Valores Monetários em Centavos Inteiros
Todos os campos financeiros armazenam números inteiros em centavos e utilizam o sufixo `_cents`:
- `financial_accounts.initial_balance_cents`: Inteiro (positivo, negativo ou zero).
- `transactions.amount_cents`: Inteiro estritamente positivo; o sinal de débito ou crédito é definido pelo campo `type`.
- `payable_items.amount_cents`: Inteiro estritamente positivo.
- **Regra de Conversão:** A conversão para representação em Reais (ex: `R$ 1.499,00`) ocorre unicamente na camada visual de formatação.

### 3.3 Entidades do Sistema

#### 3.3.1 Usuários (`users`) e Perfis (`profiles`)
- `users`:
  - `id`: UUID (Primary Key)
  - `email`: String única (normalizada em minúsculas)
  - `passwordHash`: Hash criptográfico Argon2id (ou bcrypt com custo mínimo 12) com salt individual. Hashes legados SHA-256 são suportados temporariamente para migração transparente.
  - `password_algo`: String (`'argon2id'`, `'bcrypt'` ou `'sha256'`). No próximo login bem-sucedido de um usuário com hash SHA-256, a senha é re-hasheada e o campo atualizado.
  - `full_name`: String
  - `created_at` / `updated_at`: ISO 8601 UTC
  - `deleted_at`: ISO 8601 UTC ou null
  - `version`: Inteiro
- `profiles`:
  - `id`: UUID (Primary Key)
  - `user_id`: UUID (Foreign Key -> `users.id`)
  - `full_name`: String
  - `email`: String
  - `currency`: String (Fixo em `'BRL'` na v2.x)
  - `avatar_url`: String (Opcional)
  - `created_at` / `updated_at`: ISO 8601 UTC
  - `deleted_at`: ISO 8601 UTC ou null
  - `version`: Inteiro

#### 3.3.2 Contas & Carteiras Financeiras (`financial_accounts`)
- `id`: UUID (Primary Key)
- `user_id`: UUID (Foreign Key -> `users.id`)
- `name`: String (Ex: "Conta Corrente Principal", "Nubank", "Carteira / Dinheiro")
- `account_type`: Enum (`'banco'`, `'carteira'`, `'poupanca'`, `'investimento'`, `'dinheiro'`, `'outro'`)
- `initial_balance_cents`: Inteiro representando o saldo na data base
- `initial_balance_date`: String YYYY-MM-DD (Ponto de corte para cálculo de saldo)
- `color`: String Hex (Ex: `#10B981`)
- `icon`: String identificadora (Ex: `'wallet'`, `'credit-card'`, `'banknote'`)
- `is_active`: Boolean (Permite desativar sem remover histórico de transações)
- `created_at` / `updated_at`: ISO 8601 UTC
- `deleted_at`: ISO 8601 UTC ou null
- `version`: Inteiro

#### 3.3.3 Categorias Financeiras (`categories`)
- `id`: UUID (Primary Key)
- `user_id`: UUID (Foreign Key -> `users.id`)
- `name`: String (Ex: "Alimentação", "Salário", "Moradia", "Combustível")
- `type`: Enum (`'despesa'`, `'receita'`)
- `color`: String Hex
- `icon`: String identificadora
- `is_system`: Boolean
- `created_at` / `updated_at`: ISO 8601 UTC
- `deleted_at`: ISO 8601 UTC ou null
- `version`: Inteiro

#### 3.3.4 Movimentações / Transações (`transactions`)
- `id`: UUID (Primary Key)
- `user_id`: UUID (Foreign Key -> `users.id`)
- `account_id`: UUID (Foreign Key -> `financial_accounts.id`, conta de origem)
- `destination_account_id`: UUID (Obrigatório quando `type === 'transferencia'`, nulo caso contrário)
- `category_id`: UUID (Opcional, nulo quando `type === 'transferencia'`, Foreign Key -> `categories.id`)
- `description`: String descritiva
- `amount_cents`: Inteiro estritamente positivo
- `type`: Enum (`'receita'`, `'despesa'`, `'transferencia'`)
- `transaction_date`: String YYYY-MM-DD (Data de competência do fato financeiro)
- `effective_date`: String YYYY-MM-DD (Data de compensação bancária real)
- `payment_method`: Enum (`'pix'`, `'cartao_credito'`, `'cartao_debito'`, `'dinheiro'`, `'boleto'`, `'transferencia'`, `'outro'`)
- `status`: Enum (`'realizado'`, `'pendente'`)
- `notes`: Text (Observações adicionais)
- `payee`: String (Beneficiário ou pagador)
- `tags`: Array de Strings
- `document_number`: String (Número de recibo, NF ou comprovante)
- `is_recurring`: Boolean
- `recurrence_period`: Enum (`'mensal'`, `'quinzenal'`, `'semanal'`, `'anual'`)
- `recurrence_group_id`: UUID (Identificador que agrupa todas as ocorrências de um mesmo modelo recorrente)
- `recurrence_end_date`: String YYYY-MM-DD (Data limite da recorrência, opcional)
- `import_fingerprint`: String (Hash SHA-256 de data + descrição normalizada + valor + conta + contador de ocorrência)
- `payable_item_id`: UUID (Foreign Key -> `payable_items.id`, vínculo com obrigação liquidada)
- `created_at` / `updated_at`: ISO 8601 UTC
- `deleted_at`: ISO 8601 UTC ou null
- `version`: Inteiro

#### 3.3.5 Contas a Pagar / Obrigações Futuras (`payable_items`)
- `id`: UUID (Primary Key)
- `user_id`: UUID (Foreign Key -> `users.id`)
- `description`: String (Ex: "Aluguel", "Fatura Cartão", "Energia Elétrica")
- `amount_cents`: Inteiro estritamente positivo
- `category_id`: UUID (Opcional, Foreign Key -> `categories.id`)
- `due_date`: String YYYY-MM-DD (Data de vencimento)
- `expected_account_id`: UUID (Conta prevista para o pagamento)
- `status`: Enum (`'pendente'`, `'paga'`, `'cancelada'`)
- `notes`: Text (Código de barras, chave Pix, observações)
- `is_recurring`: Boolean
- `recurrence_period`: Enum (`'mensal'`, `'quinzenal'`, `'semanal'`, `'anual'`)
- `recurrence_day`: Integer (1 a 31)
- `recurrence_group_id`: UUID (Identificador que agrupa ocorrências geradas da mesma obrigação recorrente)
- `recurrence_end_date`: String YYYY-MM-DD (Opcional)
- `transaction_id`: UUID (Foreign Key -> `transactions.id`, gerada no momento da liquidação atômica)
- `paid_at`: ISO 8601 Timestamp (Momento da confirmação de pagamento)
- `created_at` / `updated_at`: ISO 8601 UTC
- `deleted_at`: ISO 8601 UTC ou null
- `version`: Inteiro

---

## 4. Seção 4.3 Revisada: Importação Inteligente de Planilhas

### 4.1 Formatos Suportados e Limites
- **Formatos:** Excel (`.xlsx`, `.xls`) e texto delimitado (`.csv` com separador `,` ou `;` detectado automaticamente).
- **Limites de Processamento:** Até **10 MB** e até **20.000 linhas** por arquivo, validados antes do início do processamento.

### 4.2 Mapeamento de Cabeçalhos
A detecção automática compara os cabeçalhos normalizados (letras minúsculas, sem acentos, sem espaços nas extremidades) com a tabela de sinônimos canônica:

| Campo | Sinônimos Reconhecidos |
| :--- | :--- |
| **Data** | `data`, `data_movimentacao`, `date`, `dia`, `dt_lancamento` |
| **Descrição** | `descricao`, `historico`, `detalhe`, `description` |
| **Valor** | `valor`, `quantia`, `amount`, `valor_liquido` |
| **Tipo** | `tipo`, `type`, `natureza`, `debito_credito`, `e_s` |
| **Categoria** | `categoria`, `category`, `classe`, `grupo` |
| **Conta** | `conta`, `banco`, `account`, `carteira` |

*Nota:* Os termos genéricos `total` e `item` foram excluídos da detecção automática para prevenir falsos positivos com linhas de totalizador de extratos. Caso duas colunas compitam pelo mesmo campo, o sistema apresenta um seletor visual para confirmação manual do usuário.

### 4.3 Parser Monetário Canônico (`parseAnyCurrency`)
O parser converte texto ou número bruto diretamente para centavos inteiros (`number` inteiro):
1. **Remoção de Prefixos e Espaços:** Elimina `R$`, `+ R$`, `- R$`, espaços regulares e caracteres não-separáveis.
2. **Sinal:** Sinal `-` inicial, sufixo `-` ou encapsulamento em parênteses `(45,50)` definem valor negativo.
3. **Ponto e Vírgula Simultâneos:** O caractere que aparecer por último é definido estritamente como o separador decimal.
4. **Apenas Vírgula:** É tratada como separador decimal quando seguida de 1 ou 2 dígitos no final (`30,00` → 3000 centavos; `30,5` → 3050 centavos). Havendo 3 ou mais dígitos no final, é tratada como separador de milhar (`1,499` → 149900 centavos).
5. **Apenas Ponto:** Tratado como separador decimal quando seguido de 1 ou 2 dígitos (`30.00` → 3000 centavos). Com exatamente 3 dígitos após o ponto e parte inteira não vazia (`1.499`), o valor é classificado como **ambíguo** para confirmação do usuário na tela de pré-visualização.
6. **Células Numéricas do Excel:** Lidas diretamente pelo valor binário bruto da célula (`raw: true`), imunes à máscara de exibição visual.
7. **Rejeição:** Entradas vazias, textos sem algarismos (`"abc"`) ou cadeias com separadores inválidos rejeitam a linha com mensagem de erro explícita.

#### Casos de Teste Canônicos Obrigatórios
| Entrada | Centavos Inteiros | Exibição em Reais | Status |
| :--- | :---: | :---: | :---: |
| `30,00` | `3000` | R$ 30,00 | Aprovado |
| `400,00` | `40000` | R$ 400,00 | Aprovado |
| `1.499,00` | `149900` | R$ 1.499,00 | Aprovado |
| `1499.00` | `149900` | R$ 1.499,00 | Aprovado |
| `R$ 1.499,00` | `149900` | R$ 1.499,00 | Aprovado |
| `- R$ 45,50` | `-4550` | -R$ 45,50 | Aprovado |
| `(45,50)` | `-4550` | -R$ 45,50 | Aprovado |
| `0,99` | `99` | R$ 0,99 | Aprovado |
| `1.234.567,89` | `123456789` | R$ 1.234.567,89 | Aprovado |
| `1.499` | *Ambíguo* | Exige confirmação | Identificado |
| `abc` | *Inválido* | Linha Rejeitada | Rejeitado |

### 4.4 Tratamento de Datas na Importação
- **Formatos Aceitos:** `dd/mm/aaaa`, `dd/mm/aa`, `aaaa-mm-dd` e número serial do Excel.
- **Padrão:** O formato padrão adotado é brasileiro (`dd/mm`). Datas biologicamente ou civilmente impossíveis (ex: `31/02`) rejeitam a linha com indicação do erro.

### 4.5 Detecção de Duplicatas e Gravação Atômica
- **Fingerprint:** Cada linha gera um hash `import_fingerprint`. Linhas cujo fingerprint já exista na base do usuário são apresentadas marcadas como "Possível Duplicata" e desmarcadas por padrão.
- **Linhas Idênticas no Arquivo:** Múltiplas compras idênticas no mesmo dia recebem um contador incremental no fingerprint, permitindo sua importação legítima.
- **Gravação Atômica:** Ou todas as linhas selecionadas são inseridas no banco, ou nenhuma é gravada em caso de erro.
- **Desfazer Importação:** Permite a remoção em lote dos registros criados por aquela importação (aplicando *tombstone* em lote), disponível por até 24 horas.

---

## 5. Regras de Negócio e Cálculos

### 5.1 Regra Monetária Revisada
- **Operações:** Somas e subtrações operam estritamente em números inteiros em centavos.
- **Divisão em Parcelas:** O resto de centavos é somado à primeira parcela, garantindo que `soma(parcelas) === total_cents`.
- **Limite:** Valores acima de `Number.MAX_SAFE_INTEGER` são rejeitados na validação.
- **Formatação:** A função `formatCurrencyBRL(cents: number)` utiliza `Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })` recebendo `cents / 100`.

### 5.2 Impacto no Saldo das Contas
O saldo de uma conta em uma data de referência $D_{ref}$ é calculado por:
$$\text{Saldo} = \text{initial\_balance\_cents} + \sum \text{Receitas} - \sum \text{Despesas} \pm \sum \text{Transferências}$$
Critérios:
1. Apenas transações com `status === 'realizado'` e `deleted_at === null`.
2. Apenas transações com `effective_date >= initial_balance_date` e `effective_date <= D_{ref}`.
3. Transações pendentes e contas a pagar pendentes não alteram o saldo real, afetando apenas projeções futuras.

### 5.3 Sincronização, Tombstones e Resolução de Conflitos
1. **Lápides (*Tombstones*):** Exclusões físicas são proibidas na sincronização. A remoção de um item preenche `deleted_at = now()` e incrementa `version`.
2. **Resolução de Conflitos para o Mesmo `id`:**
   - 1º Critério: Vence o registro com maior `updated_at`.
   - 2º Critério: Em caso de empate de timestamp, vence o registro com maior `version`.
   - 3º Critério: Persistindo empate, vence a versão do servidor (critério determinístico).
3. **Ressurreição:** Uma edição realizada após uma exclusão possui `updated_at` superior e reativa o registro; uma exclusão posterior à edição mantém o registro como excluído.
4. **Relógio do Dispositivo:** O servidor é a autoridade temporal. O cliente calcula a defasagem temporal em relação ao servidor e ajusta as alterações locais. Alerta visual é disparado se a defasagem exceder 5 minutos.
5. **Escrita Atômica no Servidor:** O salvamento no servidor grava em arquivo temporário `.tmp`, executa sincronização de disco física (`fsync`) e realiza renomeação atômica (`fs.renameSync`) sobre o arquivo `data/financial_db.json`.

### 5.4 Transferências entre Contas
- Registradas com `type: 'transferencia'`, `account_id` (origem) e `destination_account_id` (destino).
- Debitam a conta de origem e creditam a conta de destino no mesmo valor `amount_cents` quando `status === 'realizado'`.
- Não afetam Receitas do Mês nem Despesas do Mês; o saldo total consolidado permanece inalterado.

### 5.5 Data de Competência vs. Compensação
- `transaction_date` (Competência): Usada para filtros temporais mensais, relatórios analíticos e indicadores de receitas/despesas do mês.
- `effective_date` (Compensação): Usada exclusivamente para o cálculo de saldo bancário real.

### 5.6 Recorrência
- Ao replicar uma obrigação recorrente para meses mais curtos (ex: dia 31 em abril ou fevereiro), a data de vencimento ajusta-se automaticamente para o último dia do mês.
- Replicação idempotente por `recurrence_group_id` + `ano-mes`: não cria registros já existentes nem recria itens excluídos por lápide.

### 5.7 Estorno de Liquidação de Obrigações
- A ação "Desfazer pagamento" aplica lápide (`deleted_at`) na transação vinculada, retorna a conta a pagar para o status `pendente`, limpa `transaction_id` e `paid_at`, executando a operação como transação atômica.

---

## 6. Critérios de Aceite Verificáveis

### 6.1 Painel / Visão Geral (4.1)
- [CA-01] Dado um conjunto de transações realizadas e pendentes, o Saldo Total Atual é exatamente igual à soma dos saldos iniciais das contas ativas somado ao saldo das transações realizadas após a data-base. *(Automatizado)*
- [CA-02] Transferências entre contas ativas não alteram Receitas do Mês, Despesas do Mês nem o Saldo Total Consolidado. *(Automatizado)*
- [CA-03] Em um mês sem movimentações, havendo dados em outro mês, o banner explicativo é exibido e o botão navega diretamente para o mês correto. *(Manual)*
- [CA-04] Contas a pagar vencidas aparecem destacadas em vermelho, e o clique em "Pagar" abre o modal com conta e data preenchidas. *(Manual)*

### 6.2 Movimentações & Extrato (4.2)
- [CA-05] Cada filtro (tipo, status, conta, categoria e busca textual) retorna apenas registros compatíveis, e os totalizadores batem com a soma dos itens visíveis. *(Automatizado)*
- [CA-06] Excluir uma transação preenche `deleted_at`, oculta-a da listagem e mantém o estado após recarregar e sincronizar. *(Automatizado)*
- [CA-07] Acionar "Replicar Recorrentes" duas vezes no mesmo período não cria duplicatas. *(Automatizado)*
- [CA-08] Alternar o status de uma transação entre 'realizado' e 'pendente' atualiza o saldo bancário da conta instantaneamente. *(Automatizado)*

### 6.3 Importação Inteligente (4.3)
- [CA-09] Todos os casos de teste da tabela canônica do parser `parseAnyCurrency` são aprovados com precisão em centavos. *(Automatizado)*
- [CA-10] Planilha de 10.000 linhas é lida e pré-visualizada em menos de 5 segundos. *(Automatizado)*
- [CA-11] Reimportar o mesmo arquivo marca 100% das linhas como "Possível Duplicata" com seleção desmarcada por padrão. *(Automatizado)*
- [CA-12] Interrupção abrupta no meio da importação cancela o lote sem deixar movimentações parciais. *(Automatizado)*
- [CA-13] Ação "Desfazer importação" remove exatamente os registros originados do lote importado. *(Automatizado)*

### 6.4 Contas & Carteiras (4.4)
- [CA-14] O saldo de uma conta ignora transações anteriores à sua `initial_balance_date`. *(Automatizado)*
- [CA-15] Inativar uma conta preserva o histórico de movimentações passadas e remove a conta do saldo ativo e dos seletores de novos lançamentos. *(Manual)*
- [CA-16] Excluir uma conta com transações é bloqueado com mensagem orientando a inativação. *(Automatizado)*

### 6.5 Contas a Pagar (4.5)
- [CA-17] A liquidação cria a transação realizada e marca a obrigação como paga de forma atômica. *(Automatizado)*
- [CA-18] Cliques repetidos ou duplos no botão "Pagar" debitam a conta exatamente uma única vez (idempotência). *(Automatizado)*
- [CA-19] "Desfazer pagamento" restaura o saldo da conta e retorna a obrigação ao estado pendente. *(Automatizado)*

### 6.6 Categorias (4.6)
- [CA-20] Excluir uma categoria desvincula com segurança as transações e contas a pagar, mantendo-as visíveis como "Sem categoria". *(Automatizado)*

### 6.7 Backup e Relatórios (4.7 e 4.8)
- [CA-21] O CSV exportado abre perfeitamente no Excel com acentos íntegros (UTF-8 com BOM), delimitador `;` e vírgula decimal. *(Manual)*
- [CA-22] Exportar e restaurar backup em base vazia recupera 100% das contas, movimentações, categorias e saldos originais. *(Automatizado)*

### 6.8 Sincronização e Resiliência (5.3)
- [CA-23] Em edição concorrente offline do mesmo item, prevalece o registro de maior `updated_at`. *(Automatizado)*
- [CA-24] Reiniciar o servidor com base limpa faz o navegador repopular o servidor sem perda e sem duplicatas. *(Automatizado)*
- [CA-25] Executar sincronização 10 vezes consecutivas produz resultado idempotente idêntico. *(Automatizado)*

---

## 7. Itens Adicionais do Roadmap (v3.0+)

1. **Cartão de Crédito Nativo:** Entidade de Fatura com dia de fechamento e vencimento, parcelamento automático e geração da conta a pagar consolidada.
2. **Importação Bancária em OFX:** Suporte a arquivos `.ofx` padronizados por instituições financeiras brasileiras.
3. **Módulo LGPD:** Exportação de dados do titular em pacote ZIP, expurgo definitivo sob demanda e política de privacidade.
4. **Acessibilidade WCAG 2.2 AA:** Conformidade com padrões de contraste e navegação integral por teclado e leitores de tela.
5. **Migração do Armazenamento de Arquivo para SQLite (modo WAL):** Substituição progressiva do motor JSON por banco relacional local transacional mantendo as mesmas interfaces REST.

---

## 8. Plano de Migração (v2.5 → v2.6)

1. **Backup Preventivo:** Geração e armazenamento compulsório de cópia íntegra de `financial_db.json` e do armazenamento local.
2. **Conversão de Valores para Centavos:** Multiplicação por 100 (`amount_cents = Math.round(amount * 100)`) em contas, transações e contas a pagar.
3. **Atribuição de Metadados de Sincronização:** Definição de `deleted_at = null` e `version = 1` para todos os registros pré-existentes.
4. **Transição de Hashes de Senha:** Suporte no endpoint de autenticação para re-hashear senhas SHA-256 para Argon2id no primeiro login do usuário.
5. **Auditoria de Saldos:** Comparação automatizada dos saldos antes e após a migração.

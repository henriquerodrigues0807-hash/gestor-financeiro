import React, { useState, useRef } from 'react';
import {
  X,
  Upload,
  FileSpreadsheet,
  CheckCircle2,
  AlertCircle,
  Download,
  ArrowUpRight,
  ArrowDownLeft,
  ChevronRight,
  RefreshCw,
  HelpCircle,
  FileText
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { FinancialAccount, Category } from '../types/financial';
import { formatCurrencyBRL, parseAnyCurrency } from '../utils/financialCalculations';
import { financialService } from '../services/financialService';

interface ImportSpreadsheetModalProps {
  isOpen: boolean;
  onClose: () => void;
  accounts: FinancialAccount[];
  categories: Category[];
  onSuccess: (count: number, detectedPeriod?: { month: number; year: number }) => void;
}

interface ParsedTransactionRow {
  date: string;
  description: string;
  amount: number;
  type: 'receita' | 'despesa';
  categoryName?: string;
  accountName?: string;
  notes?: string;
  status: 'realizado' | 'pendente';
  rawRow: any;
}

interface ColumnMapping {
  dateCol: string;
  descCol: string;
  amountCol: string;
  typeCol: string;
  catCol: string;
  accountCol: string;
  notesCol: string;
}

function normalizeStr(val: any): string {
  if (val === null || val === undefined) return '';
  return String(val)
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export const ImportSpreadsheetModal: React.FC<ImportSpreadsheetModalProps> = ({
  isOpen,
  onClose,
  accounts,
  categories,
  onSuccess,
}) => {
  const [file, setFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [selectedSheet, setSelectedSheet] = useState<string>('');
  const [rawHeaders, setRawHeaders] = useState<string[]>([]);
  const [rawSheetData, setRawSheetData] = useState<any[]>([]);
  const [columnMapping, setColumnMapping] = useState<ColumnMapping>({
    dateCol: '',
    descCol: '',
    amountCol: '',
    typeCol: '',
    catCol: '',
    accountCol: '',
    notesCol: '',
  });

  // Fallbacks
  const [defaultAccountId, setDefaultAccountId] = useState<string>(
    accounts.find(a => a.is_active)?.id || accounts[0]?.id || ''
  );
  const [defaultExpenseCatId, setDefaultExpenseCatId] = useState<string>(
    categories.find(c => c.type === 'despesa')?.id || categories[0]?.id || ''
  );
  const [defaultIncomeCatId, setDefaultIncomeCatId] = useState<string>(
    categories.find(c => c.type === 'receita')?.id || categories[0]?.id || ''
  );

  // Monetary value interpretation mode (Reais vs Integer Cents)
  const [valueMode, setValueMode] = useState<'auto' | 'reais' | 'centavos'>('auto');
  const [autoDetectedCents, setAutoDetectedCents] = useState<boolean>(false);

  const [parsedRows, setParsedRows] = useState<ParsedTransactionRow[]>([]);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isImporting, setIsImporting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  // Smart detector for spreadsheets that export integer cents (e.g. 3000 = R$ 30,00, 149900 = R$ 1.499,00)
  const checkLikelyCents = (rows: any[], amountCol: string): boolean => {
    if (!rows || !rows.length || !amountCol) return false;
    let integerHighCount = 0;
    let explicitDecimalCount = 0;
    let totalValid = 0;

    for (const r of rows) {
      const raw = r[amountCol];
      if (raw === null || raw === undefined || raw === '') continue;
      const str = String(raw).trim().replace(/[R$\s()+-]/g, '');
      if (!str) continue;

      totalValid++;

      // If it contains explicit comma or dot with 2 decimal places (e.g. 1499,00 or 45.90)
      if (str.includes(',') || (str.includes('.') && str.split('.')[1]?.length <= 2)) {
        explicitDecimalCount++;
      } else {
        const digitsOnly = str.replace(/[^\d]/g, '');
        const num = parseInt(digitsOnly, 10);
        // Numbers like 3000, 27700, 40000, 149900, 50369
        if (!isNaN(num) && num >= 100) {
          integerHighCount++;
        }
      }
    }

    if (totalValid === 0) return false;
    // If majority are large integers without comma/dot and zero/minimal explicit decimals
    return integerHighCount >= (totalValid * 0.5) && explicitDecimalCount === 0;
  };

  // Auto-detect best column matches
  const detectColumns = (headers: string[]): ColumnMapping => {
    const mapping: ColumnMapping = {
      dateCol: '',
      descCol: '',
      amountCol: '',
      typeCol: '',
      catCol: '',
      accountCol: '',
      notesCol: '',
    };

    for (const h of headers) {
      const norm = normalizeStr(h);

      // Date
      if (!mapping.dateCol && (norm.includes('data') || norm.includes('date') || norm === 'dia' || norm.includes('dt'))) {
        mapping.dateCol = h;
      }
      // Description
      else if (!mapping.descCol && (norm.includes('desc') || norm.includes('hist') || norm.includes('memo') || norm.includes('detalhe') || norm.includes('titulo') || norm.includes('nome') || norm === 'item')) {
        mapping.descCol = h;
      }
      // Amount
      else if (!mapping.amountCol && (norm.includes('valor') || norm.includes('amount') || norm.includes('quantia') || norm.includes('montante') || norm.includes('preco') || norm.includes('total') || norm === 'vlr')) {
        mapping.amountCol = h;
      }
      // Type
      else if (!mapping.typeCol && (norm.includes('tipo') || norm.includes('natureza') || norm === 'd/c' || norm === 'dc' || norm.includes('operacao'))) {
        mapping.typeCol = h;
      }
      // Category
      else if (!mapping.catCol && (norm.includes('cat') || norm.includes('classif') || norm.includes('grupo') || norm.includes('tag'))) {
        mapping.catCol = h;
      }
      // Account
      else if (!mapping.accountCol && (norm.includes('conta') || norm.includes('banco') || norm.includes('carteira') || norm.includes('origem'))) {
        mapping.accountCol = h;
      }
      // Notes
      else if (!mapping.notesCol && (norm.includes('obs') || norm.includes('nota') || norm.includes('info') || norm.includes('coment'))) {
        mapping.notesCol = h;
      }
    }

    return mapping;
  };

  // Convert raw value to date string YYYY-MM-DD
  const parseExcelDate = (val: any): string => {
    if (!val) return new Date().toISOString().split('T')[0];

    // Serial Excel Date number
    if (typeof val === 'number') {
      const parsed = XLSX.SSF.parse_date_code(val);
      if (parsed) {
        const y = parsed.y;
        const m = String(parsed.m).padStart(2, '0');
        const d = String(parsed.d).padStart(2, '0');
        return `${y}-${m}-${d}`;
      }
    }

    const str = String(val).trim();
    // YYYY-MM-DD
    if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
      return str.slice(0, 10);
    }
    // DD/MM/YYYY
    if (/^\d{1,2}\/\d{1,2}\/\d{4}/.test(str)) {
      const parts = str.split('/');
      return `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
    }
    // DD-MM-YYYY
    if (/^\d{1,2}-\d{1,2}-\d{4}/.test(str)) {
      const parts = str.split('-');
      return `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
    }

    const dt = new Date(str);
    if (!isNaN(dt.getTime())) {
      return dt.toISOString().split('T')[0];
    }

    return new Date().toISOString().split('T')[0];
  };

  // Convert raw amount to number and identify sign with full Brazilian & international precision
  const parseAmountAndType = (
    rawAmount: any,
    rawType: any,
    isCentsMode: boolean
  ): { amount: number; type: 'receita' | 'despesa' } => {
    const isExplicitNegative =
      (typeof rawAmount === 'number' && rawAmount < 0) ||
      (typeof rawAmount === 'string' && (rawAmount.startsWith('-') || rawAmount.endsWith('-') || rawAmount.includes('(')));

    let num = Math.abs(parseAnyCurrency(rawAmount));

    // When in centavos mode:
    // If raw value did not already have explicit decimals like '1.499,00' or '30,00' or '45.90'
    if (isCentsMode) {
      const rawStr = String(rawAmount || '').trim().replace(/[R$\s()+-]/g, '');
      const hasExplicitDecimal = rawStr.includes(',') || (rawStr.includes('.') && rawStr.split('.')[1]?.length <= 2);
      if (!hasExplicitDecimal && num >= 1) {
        num = Math.round(num) / 100;
      }
    }

    // Determine type
    let type: 'receita' | 'despesa' = isExplicitNegative ? 'despesa' : 'despesa';

    const typeStr = normalizeStr(rawType);
    if (
      typeStr.includes('receita') ||
      typeStr.includes('entrada') ||
      typeStr.includes('credito') ||
      typeStr === 'c' ||
      typeStr === '+' ||
      typeStr.includes('rendimento')
    ) {
      type = 'receita';
    } else if (
      typeStr.includes('despesa') ||
      typeStr.includes('saida') ||
      typeStr.includes('debito') ||
      typeStr === 'd' ||
      typeStr === '-' ||
      typeStr.includes('gasto')
    ) {
      type = 'despesa';
    } else if (isExplicitNegative) {
      type = 'despesa';
    }

    return { amount: num, type };
  };

  // Reprocess rows based on active mapping and currency format
  const processRows = (
    rows: any[],
    mapping: ColumnMapping,
    currentValueMode = valueMode,
    currentDetectedCents = autoDetectedCents
  ) => {
    if (!rows.length || !mapping.amountCol) {
      setParsedRows([]);
      return;
    }

    const isCents = currentValueMode === 'centavos' || (currentValueMode === 'auto' && currentDetectedCents);
    const processed: ParsedTransactionRow[] = [];

    for (const r of rows) {
      const rawAmt = r[mapping.amountCol];
      const rawType = mapping.typeCol ? r[mapping.typeCol] : undefined;
      const { amount, type } = parseAmountAndType(rawAmt, rawType, isCents);

      if (amount <= 0) continue; // Skip rows without monetary value

      const rawDesc = mapping.descCol ? r[mapping.descCol] : '';
      const description = String(rawDesc || 'Movimentação sem descrição').trim();

      const rawDate = mapping.dateCol ? r[mapping.dateCol] : undefined;
      const date = parseExcelDate(rawDate);

      const categoryName = mapping.catCol ? String(r[mapping.catCol] || '').trim() : undefined;
      const accountName = mapping.accountCol ? String(r[mapping.accountCol] || '').trim() : undefined;
      const notes = mapping.notesCol ? String(r[mapping.notesCol] || '').trim() : undefined;

      processed.push({
        date,
        description,
        amount,
        type,
        categoryName,
        accountName,
        notes,
        status: 'realizado',
        rawRow: r,
      });
    }

    setParsedRows(processed);
  };

  // Handle file reading
  const handleFile = async (selectedFile: File) => {
    setPreviewError(null);
    setIsLoading(true);
    setFile(selectedFile);

    try {
      const buffer = await selectedFile.arrayBuffer();
      // Crucial: raw: true prevents SheetJS from stripping commas from Brazilian currency (e.g. turning 30,00 into 3000)
      const workbook = XLSX.read(buffer, { type: 'array', raw: true, cellDates: false });

      if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
        throw new Error('Nenhuma planilha encontrada no arquivo.');
      }

      setSheetNames(workbook.SheetNames);
      const firstSheet = workbook.SheetNames[0];
      setSelectedSheet(firstSheet);

      const worksheet = workbook.Sheets[firstSheet];
      const jsonData: any[] = XLSX.utils.sheet_to_json(worksheet, { defval: '', raw: false });

      if (jsonData.length === 0) {
        throw new Error('A planilha está vazia ou sem linhas de dados legíveis.');
      }

      const headers = Object.keys(jsonData[0]);
      setRawHeaders(headers);
      setRawSheetData(jsonData);

      const detected = detectColumns(headers);
      setColumnMapping(detected);

      // Detect if amount column is exported in integer cents
      const isCents = checkLikelyCents(jsonData, detected.amountCol);
      setAutoDetectedCents(isCents);
      processRows(jsonData, detected, valueMode, isCents);
    } catch (err: any) {
      setPreviewError(err.message || 'Erro ao ler arquivo da planilha.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSheetChange = (sheetName: string) => {
    setSelectedSheet(sheetName);
    if (!file) return;

    file.arrayBuffer().then((buffer) => {
      const workbook = XLSX.read(buffer, { type: 'array', raw: true, cellDates: false });
      const worksheet = workbook.Sheets[sheetName];
      const jsonData: any[] = XLSX.utils.sheet_to_json(worksheet, { defval: '', raw: false });

      if (jsonData.length > 0) {
        const headers = Object.keys(jsonData[0]);
        setRawHeaders(headers);
        setRawSheetData(jsonData);
        const detected = detectColumns(headers);
        setColumnMapping(detected);
        const isCents = checkLikelyCents(jsonData, detected.amountCol);
        setAutoDetectedCents(isCents);
        processRows(jsonData, detected, valueMode, isCents);
      } else {
        setRawHeaders([]);
        setRawSheetData([]);
        setParsedRows([]);
      }
    });
  };

  const handleMappingChange = (field: keyof ColumnMapping, value: string) => {
    const updated = { ...columnMapping, [field]: value };
    setColumnMapping(updated);
    let isCents = autoDetectedCents;
    if (field === 'amountCol') {
      isCents = checkLikelyCents(rawSheetData, value);
      setAutoDetectedCents(isCents);
    }
    processRows(rawSheetData, updated, valueMode, isCents);
  };

  const handleValueModeChange = (mode: 'auto' | 'reais' | 'centavos') => {
    setValueMode(mode);
    processRows(rawSheetData, columnMapping, mode, autoDetectedCents);
  };

  // Download template file (.xlsx)
  const handleDownloadTemplate = () => {
    const sampleData = [
      {
        Data: '15/10/2026',
        Descricao: 'Salário Mensal',
        Valor: 5400.00,
        Tipo: 'Receita',
        Categoria: 'Salário & Renda',
        Conta: accounts[0]?.name || 'Conta Corrente',
        Observacao: 'Adiantamento mensal'
      },
      {
        Data: '16/10/2026',
        Descricao: 'Supermercado Mensal',
        Valor: 485.50,
        Tipo: 'Despesa',
        Categoria: 'Alimentação',
        Conta: accounts[0]?.name || 'Conta Corrente',
        Observacao: 'Compras da semana'
      },
      {
        Data: '18/10/2026',
        Descricao: 'Combustível Posto',
        Valor: 150.00,
        Tipo: 'Despesa',
        Categoria: 'Transporte',
        Conta: accounts[0]?.name || 'Conta Corrente',
        Observacao: 'Gasolina comum'
      },
      {
        Data: '20/10/2026',
        Descricao: 'Freelance Design',
        Valor: 1200.00,
        Tipo: 'Receita',
        Categoria: 'Investimentos & Extras',
        Conta: accounts[0]?.name || 'Conta Corrente',
        Observacao: 'Projeto landing page'
      }
    ];

    const ws = XLSX.utils.json_to_sheet(sampleData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Movimentacoes');
    XLSX.writeFile(wb, 'modelo_importacao_movimentacoes.xlsx');
  };

  // Execute batch import
  const handleImport = async () => {
    if (parsedRows.length === 0) return;
    setIsImporting(true);
    setPreviewError(null);

    try {
      const payload = parsedRows.map(row => {
        // Resolve account
        let matchedAccountId = defaultAccountId;
        if (row.accountName) {
          const norm = normalizeStr(row.accountName);
          const found = accounts.find(a => normalizeStr(a.name).includes(norm) || norm.includes(normalizeStr(a.name)));
          if (found) matchedAccountId = found.id;
        }

        // Resolve category
        let matchedCategoryId = row.type === 'receita' ? defaultIncomeCatId : defaultExpenseCatId;
        if (row.categoryName) {
          const norm = normalizeStr(row.categoryName);
          const found = categories.find(c => normalizeStr(c.name).includes(norm) || norm.includes(normalizeStr(c.name)));
          if (found) matchedCategoryId = found.id;
        }

        return {
          description: row.description,
          amount: row.amount,
          type: row.type,
          transaction_date: row.date,
          account_id: matchedAccountId,
          category_id: matchedCategoryId,
          notes: row.notes,
          status: row.status,
          payment_method: 'outro',
        };
      });

      const res = await financialService.importTransactionsBatch(payload);

      // Determine predominant or latest month & year from imported transactions
      let detectedPeriod: { month: number; year: number } | undefined = undefined;
      const monthCounts = new Map<string, number>();
      for (const row of parsedRows) {
        if (row.date) {
          const parts = row.date.split('-');
          if (parts.length >= 2) {
            const key = `${parts[0]}-${parts[1]}`;
            monthCounts.set(key, (monthCounts.get(key) || 0) + 1);
          }
        }
      }

      if (monthCounts.size > 0) {
        // Find month with highest count
        let bestKey = '';
        let maxCount = -1;
        for (const [k, c] of monthCounts.entries()) {
          if (c > maxCount) {
            maxCount = c;
            bestKey = k;
          }
        }
        if (bestKey) {
          const [yStr, mStr] = bestKey.split('-');
          detectedPeriod = { month: parseInt(mStr, 10), year: parseInt(yStr, 10) };
        }
      }

      onSuccess(res.count, detectedPeriod);
      onClose();
    } catch (err: any) {
      setPreviewError(err.message || 'Falha ao importar movimentações.');
    } finally {
      setIsImporting(false);
    }
  };

  // Preview totals
  const totalReceitas = parsedRows
    .filter(r => r.type === 'receita')
    .reduce((acc, r) => acc + r.amount, 0);

  const totalDespesas = parsedRows
    .filter(r => r.type === 'despesa')
    .reduce((acc, r) => acc + r.amount, 0);

  const countReceitas = parsedRows.filter(r => r.type === 'receita').length;
  const countDespesas = parsedRows.filter(r => r.type === 'despesa').length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/85 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-4xl max-h-[92vh] flex flex-col bg-[#0B0F15] border border-[#192230] rounded-2xl shadow-2xl text-slate-100 overflow-hidden">
        
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b border-[#16202D] bg-[#0E131B]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#a3e635]/10 border border-[#a3e635]/30 flex items-center justify-center text-[#a3e635]">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                Importar Planilha de Movimentações
              </h2>
              <p className="text-xs text-slate-400">
                Suporta arquivos Excel (.xlsx, .xls) e CSV (.csv) com detecção inteligente de colunas
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleDownloadTemplate}
              className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-300 hover:text-white bg-[#141B26] hover:bg-[#1A2332] border border-[#233144] transition-colors"
              title="Baixar planilha modelo de exemplo"
            >
              <Download className="w-3.5 h-3.5 text-slate-400" />
              <span>Modelo de Exemplo</span>
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#16202D] transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {previewError && (
            <div className="p-3.5 rounded-xl bg-red-950/40 border border-red-500/40 text-red-200 text-xs flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <div className="flex-1">{previewError}</div>
            </div>
          )}

          {/* Upload Area */}
          {!file ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                  handleFile(e.dataTransfer.files[0]);
                }
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`p-8 border-2 border-dashed rounded-2xl flex flex-col items-center justify-center gap-3 cursor-pointer transition-all ${
                isDragging
                  ? 'border-[#a3e635] bg-[#a3e635]/5 scale-[0.99]'
                  : 'border-[#233144] hover:border-[#a3e635]/60 hover:bg-[#101621]'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files[0]) {
                    handleFile(e.target.files[0]);
                  }
                }}
              />
              <div className="w-14 h-14 rounded-2xl bg-[#141B26] border border-[#233144] flex items-center justify-center text-[#a3e635] shadow-lg">
                <Upload className="w-7 h-7" />
              </div>
              <div className="text-center">
                <p className="text-sm font-semibold text-white">
                  Clique para selecionar ou arraste sua planilha aqui
                </p>
                <p className="text-xs text-slate-400 mt-1">
                  Formatos aceitos: Microsoft Excel (.xlsx, .xls) ou Texto delimitado (.csv)
                </p>
              </div>
              <div className="flex items-center gap-4 mt-2 text-[11px] text-slate-500">
                <span>• Detecção automática de cabeçalhos</span>
                <span>• Suporte a moedas em Real (R$)</span>
                <span>• Datas em padrão brasileiro (DD/MM/AAAA)</span>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {/* File Info Bar */}
              <div className="p-3.5 rounded-xl bg-[#0E131B] border border-[#192230] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-[#a3e635]/15 border border-[#a3e635]/30 flex items-center justify-center text-[#a3e635] shrink-0">
                    <FileSpreadsheet className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-white truncate">{file.name}</p>
                    <p className="text-[11px] text-slate-400">
                      {(file.size / 1024).toFixed(1)} KB • {rawSheetData.length} linhas lidas
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {sheetNames.length > 1 && (
                    <div className="flex items-center gap-1.5 bg-[#141B26] border border-[#233144] px-2.5 py-1 rounded-lg text-xs">
                      <span className="text-slate-400">Aba:</span>
                      <select
                        value={selectedSheet}
                        onChange={(e) => handleSheetChange(e.target.value)}
                        className="bg-transparent text-white font-medium focus:outline-none cursor-pointer"
                      >
                        {sheetNames.map((s) => (
                          <option key={s} value={s} className="bg-[#0B0F15] text-white">
                            {s}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <button
                    onClick={() => {
                      setFile(null);
                      setParsedRows([]);
                      setRawSheetData([]);
                    }}
                    className="px-2.5 py-1 text-xs text-slate-400 hover:text-white bg-[#141B26] hover:bg-[#1A2332] border border-[#233144] rounded-lg transition-colors"
                  >
                    Trocar arquivo
                  </button>
                </div>
              </div>

              {/* Column Mapping Section */}
              <div className="p-4 rounded-xl bg-[#080C10] border border-[#16202D] space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#a3e635]" />
                    Mapeamento das Colunas da Planilha
                  </h4>
                  <span className="text-[11px] text-slate-500">
                    Ajuste caso a coluna detectada não corresponda
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 text-xs">
                  {/* Data */}
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1 font-medium">
                      Data <span className="text-red-400">*</span>
                    </label>
                    <select
                      value={columnMapping.dateCol}
                      onChange={(e) => handleMappingChange('dateCol', e.target.value)}
                      className="w-full bg-[#121822] border border-[#1E293B] rounded-lg px-2.5 py-1.5 text-white focus:outline-none focus:border-[#a3e635]"
                    >
                      <option value="">-- Não mapeada (Hoje) --</option>
                      {rawHeaders.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Descrição */}
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1 font-medium">
                      Descrição <span className="text-red-400">*</span>
                    </label>
                    <select
                      value={columnMapping.descCol}
                      onChange={(e) => handleMappingChange('descCol', e.target.value)}
                      className="w-full bg-[#121822] border border-[#1E293B] rounded-lg px-2.5 py-1.5 text-white focus:outline-none focus:border-[#a3e635]"
                    >
                      <option value="">-- Selecione a coluna --</option>
                      {rawHeaders.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Valor */}
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1 font-medium">
                      Valor <span className="text-red-400">*</span>
                    </label>
                    <select
                      value={columnMapping.amountCol}
                      onChange={(e) => handleMappingChange('amountCol', e.target.value)}
                      className="w-full bg-[#121822] border border-[#1E293B] rounded-lg px-2.5 py-1.5 text-white focus:outline-none focus:border-[#a3e635]"
                    >
                      <option value="">-- Selecione a coluna --</option>
                      {rawHeaders.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Tipo */}
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1 font-medium">
                      Tipo (Receita/Despesa)
                    </label>
                    <select
                      value={columnMapping.typeCol}
                      onChange={(e) => handleMappingChange('typeCol', e.target.value)}
                      className="w-full bg-[#121822] border border-[#1E293B] rounded-lg px-2.5 py-1.5 text-white focus:outline-none focus:border-[#a3e635]"
                    >
                      <option value="">-- Pelo sinal do valor --</option>
                      {rawHeaders.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Categoria */}
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1 font-medium">
                      Categoria (Opcional)
                    </label>
                    <select
                      value={columnMapping.catCol}
                      onChange={(e) => handleMappingChange('catCol', e.target.value)}
                      className="w-full bg-[#121822] border border-[#1E293B] rounded-lg px-2.5 py-1.5 text-white focus:outline-none focus:border-[#a3e635]"
                    >
                      <option value="">-- Usar Categoria Padrão --</option>
                      {rawHeaders.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Conta */}
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1 font-medium">
                      Conta / Banco (Opcional)
                    </label>
                    <select
                      value={columnMapping.accountCol}
                      onChange={(e) => handleMappingChange('accountCol', e.target.value)}
                      className="w-full bg-[#121822] border border-[#1E293B] rounded-lg px-2.5 py-1.5 text-white focus:outline-none focus:border-[#a3e635]"
                    >
                      <option value="">-- Usar Conta Padrão --</option>
                      {rawHeaders.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Formato de Valor (Reais vs Centavos) */}
                  <div className="col-span-2 sm:col-span-1">
                    <label className="block text-[11px] text-slate-400 mb-1 font-medium">
                      Formato da Moeda
                    </label>
                    <select
                      value={valueMode}
                      onChange={(e) => handleValueModeChange(e.target.value as any)}
                      className="w-full bg-[#121822] border border-[#1E293B] rounded-lg px-2.5 py-1.5 text-[#a3e635] font-semibold focus:outline-none focus:border-[#a3e635]"
                    >
                      <option value="auto">
                        Auto ({autoDetectedCents ? 'Centavos 100x' : 'Reais'})
                      </option>
                      <option value="reais">Reais (R$ 1.499,00 / 30,00)</option>
                      <option value="centavos">Centavos (149900 = R$ 1.499,00)</option>
                    </select>
                  </div>
                </div>

                {/* Status Banner for Value Mode */}
                {(valueMode === 'centavos' || (valueMode === 'auto' && autoDetectedCents)) ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-[#a3e635]/10 border border-[#a3e635]/30 text-xs">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-[#a3e635] shrink-0" />
                      <span className="text-[#a3e635] font-medium">
                        Modo Centavos Ativo: valores como 3000 são importados como R$ 30,00 e 149900 como R$ 1.499,00.
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleValueModeChange('reais')}
                      className="px-2.5 py-1 text-[11px] font-semibold text-slate-300 hover:text-white bg-[#141B26] hover:bg-[#1A2332] border border-[#233144] rounded-md transition-colors"
                    >
                      Alternar para Reais (sem dividir)
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-[#141B26] border border-[#233144] text-xs">
                    <span className="text-slate-400">
                      Modo Reais Ativo: os números são lidos diretamente em Reais (ex: 30 = R$ 30,00).
                    </span>
                    <button
                      type="button"
                      onClick={() => handleValueModeChange('centavos')}
                      className="px-2.5 py-1 text-[11px] font-semibold text-[#a3e635] hover:bg-[#a3e635]/10 border border-[#a3e635]/30 rounded-md transition-colors"
                    >
                      Valores estão em Centavos? (ex: 3000 = R$ 30,00)
                    </button>
                  </div>
                )}
              </div>

              {/* Fallback Defaults */}
              <div className="p-4 rounded-xl bg-[#0E131B] border border-[#192230] space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  Valores Padrão para Itens Não Vinculados
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Conta Padrão:
                    </label>
                    <select
                      value={defaultAccountId}
                      onChange={(e) => setDefaultAccountId(e.target.value)}
                      className="w-full bg-[#141B26] border border-[#233144] rounded-lg px-2.5 py-1.5 text-white focus:outline-none focus:border-[#a3e635]"
                    >
                      {accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Categoria Padrão (Despesas):
                    </label>
                    <select
                      value={defaultExpenseCatId}
                      onChange={(e) => setDefaultExpenseCatId(e.target.value)}
                      className="w-full bg-[#141B26] border border-[#233144] rounded-lg px-2.5 py-1.5 text-white focus:outline-none focus:border-[#a3e635]"
                    >
                      {categories
                        .filter((c) => c.type === 'despesa')
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Categoria Padrão (Receitas):
                    </label>
                    <select
                      value={defaultIncomeCatId}
                      onChange={(e) => setDefaultIncomeCatId(e.target.value)}
                      className="w-full bg-[#141B26] border border-[#233144] rounded-lg px-2.5 py-1.5 text-white focus:outline-none focus:border-[#a3e635]"
                    >
                      {categories
                        .filter((c) => c.type === 'receita')
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>
              </div>

              {/* Summary Stats */}
              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="p-3 rounded-xl bg-[#0E131B] border border-[#192230]">
                  <p className="text-[11px] text-slate-400 uppercase tracking-wider font-semibold">Total Linhas Válidas</p>
                  <p className="text-lg font-bold text-white mt-0.5 font-mono tabular-nums">{parsedRows.length}</p>
                  <p className="text-[10px] text-slate-500 mt-0.5">prontas para importar</p>
                </div>

                <div className="p-3 rounded-xl bg-emerald-950/20 border border-emerald-900/30">
                  <p className="text-[11px] text-emerald-400 uppercase tracking-wider font-semibold">Receitas ({countReceitas})</p>
                  <p className="text-lg font-bold text-emerald-400 mt-0.5 font-mono tabular-nums">
                    {formatCurrencyBRL(totalReceitas)}
                  </p>
                  <p className="text-[10px] text-emerald-500/70 mt-0.5">entradas identificadas</p>
                </div>

                <div className="p-3 rounded-xl bg-rose-950/20 border border-rose-900/30">
                  <p className="text-[11px] text-rose-400 uppercase tracking-wider font-semibold">Despesas ({countDespesas})</p>
                  <p className="text-lg font-bold text-rose-400 mt-0.5 font-mono tabular-nums">
                    {formatCurrencyBRL(totalDespesas)}
                  </p>
                  <p className="text-[10px] text-rose-500/70 mt-0.5">saídas identificadas</p>
                </div>
              </div>

              {/* Preview Table */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span className="font-semibold text-slate-300">
                    Pré-visualização (primeiras {Math.min(parsedRows.length, 10)} movimentações)
                  </span>
                  <span>{parsedRows.length} encontradas</span>
                </div>

                <div className="overflow-x-auto rounded-xl border border-[#1E293B] bg-[#080C10] max-h-56">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#121822] text-slate-400 uppercase text-[10px] tracking-wider sticky top-0">
                      <tr>
                        <th className="py-2 px-3">Data</th>
                        <th className="py-2 px-3">Descrição</th>
                        <th className="py-2 px-3">Tipo</th>
                        <th className="py-2 px-3">Valor</th>
                        <th className="py-2 px-3">Categoria Detectada</th>
                        <th className="py-2 px-3">Conta Detectada</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#16202D] text-slate-300">
                      {parsedRows.slice(0, 10).map((row, idx) => (
                        <tr key={idx} className="hover:bg-[#101722] transition-colors">
                          <td className="py-2 px-3 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                            {row.date.split('-').reverse().join('/')}
                          </td>
                          <td className="py-2 px-3 font-medium text-white max-w-[200px] truncate">
                            {row.description}
                          </td>
                          <td className="py-2 px-3">
                            <span
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                row.type === 'receita'
                                  ? 'bg-emerald-950/60 text-emerald-400 border border-emerald-800/40'
                                  : 'bg-rose-950/60 text-rose-400 border border-rose-800/40'
                              }`}
                            >
                              {row.type === 'receita' ? (
                                <ArrowUpRight className="w-3 h-3" />
                              ) : (
                                <ArrowDownLeft className="w-3 h-3" />
                              )}
                              {row.type === 'receita' ? 'Receita' : 'Despesa'}
                            </span>
                          </td>
                          <td className={`py-2 px-3 font-mono font-semibold whitespace-nowrap ${
                            row.type === 'receita' ? 'text-emerald-400' : 'text-rose-400'
                          }`}>
                            {row.type === 'receita' ? '+' : '-'} {formatCurrencyBRL(row.amount)}
                          </td>
                          <td className="py-2 px-3 text-slate-400 text-[11px]">
                            {row.categoryName || '(padrão)'}
                          </td>
                          <td className="py-2 px-3 text-slate-400 text-[11px]">
                            {row.accountName || '(padrão)'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="p-4 border-t border-[#16202D] bg-[#0E131B] flex items-center justify-between gap-3">
          <p className="text-[11px] text-slate-400 hidden sm:block">
            {parsedRows.length > 0 ? (
              <span>Pronto para importar <strong>{parsedRows.length}</strong> movimentações com persistência local segura.</span>
            ) : (
              <span>Envie um arquivo para visualizar o resumo antes de gravar.</span>
            )}
          </p>

          <div className="flex items-center gap-2.5 ml-auto">
            <button
              type="button"
              onClick={onClose}
              disabled={isImporting}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-[#141B26] hover:bg-[#1A2332] text-slate-300 border border-[#233144] transition-colors"
            >
              Cancelar
            </button>

            <button
              type="button"
              onClick={handleImport}
              disabled={parsedRows.length === 0 || isImporting}
              className="flex items-center gap-2 px-5 py-2 rounded-xl text-xs font-bold bg-[#a3e635] hover:bg-[#90cf2c] text-[#090D12] shadow-md shadow-[#a3e635]/20 disabled:opacity-40 disabled:cursor-not-allowed transition-transform active:scale-95 cursor-pointer"
            >
              {isImporting ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Importando...</span>
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4 stroke-[2.5]" />
                  <span>Importar {parsedRows.length > 0 ? `${parsedRows.length} Movimentações` : 'Planilha'}</span>
                </>
              )}
            </button>
          </div>
        </div>

      </div>
    </div>
  );
};

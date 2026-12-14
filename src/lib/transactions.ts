import type { TransactionItem } from '../types/portfolio';
import { parseTxTime, toLocalDateInputValue } from './format';

function transactionDateKey(transaction: TransactionItem): string {
  if (transaction.dateIso && /^\d{4}-\d{2}-\d{2}$/.test(transaction.dateIso)) {
    return transaction.dateIso;
  }
  const parsed = parseTxTime(undefined, transaction.date);
  return parsed ? toLocalDateInputValue(parsed) : '';
}

function quantityDelta(transaction: TransactionItem): number {
  const qty = Number(transaction.qtyNum) || 0;
  if (transaction.type === 'Alış' || transaction.type === 'Mevcut Varlık') return qty;
  if (transaction.type === 'Satış') return -qty;
  return 0;
}

function isEditedTransaction(transaction: TransactionItem, editingTx: TransactionItem): boolean {
  return editingTx.id ? transaction.id === editingTx.id : transaction.rowNum === editingTx.rowNum;
}

export function calculateAvailableQuantity(
  currentQuantity: number,
  transactions: TransactionItem[],
  assetClass: string,
  code: string,
  date: string,
  editingTx: TransactionItem | null,
  now = new Date()
): number {
  const normalizedCode = code.trim().toUpperCase();
  const editedDelta =
    editingTx &&
    editingTx.assetClass === assetClass &&
    editingTx.code.trim().toUpperCase() === normalizedCode
      ? quantityDelta(editingTx)
      : 0;
  const createdAt = editingTx?.createdAt ? new Date(editingTx.createdAt).getTime() : now.getTime();
  const balanceWithoutEditedTransaction = (Number(currentQuantity) || 0) - editedDelta;
  const laterQuantityChange = (transactions || []).reduce((sum, transaction) => {
    if (editingTx && isEditedTransaction(transaction, editingTx)) return sum;
    if (
      transaction.assetClass !== assetClass ||
      transaction.code.trim().toUpperCase() !== normalizedCode
    ) {
      return sum;
    }

    const transactionDate = transactionDateKey(transaction);
    if (!transactionDate || transactionDate < date) return sum;
    if (transactionDate === date && transaction.createdAt) {
      const transactionCreatedAt = new Date(transaction.createdAt).getTime();
      if (Number.isFinite(transactionCreatedAt) && transactionCreatedAt > createdAt) return sum;
    }
    return sum + quantityDelta(transaction);
  }, 0);

  return Math.max(0, balanceWithoutEditedTransaction - laterQuantityChange);
}

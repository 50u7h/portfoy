import { describe, expect, it } from 'vitest';
import type { TransactionItem } from '../types/portfolio';
import { calculateAvailableQuantity } from './transactions';

function transaction(
  overrides: Partial<TransactionItem> & Pick<TransactionItem, 'dateIso' | 'type' | 'qtyNum' | 'createdAt'>
): TransactionItem {
  return {
    rowNum: 2,
    id: '',
    date: '',
    assetClass: 'Fon',
    code: 'TTE',
    name: 'Test Fonu',
    qty: String(overrides.qtyNum),
    unitPrice: '1',
    totalCost: String(overrides.qtyNum),
    unitPriceNum: 1,
    totalCostNum: overrides.qtyNum,
    institution: 'İş Bankası',
    notes: '',
    ...overrides
  };
}

describe('calculateAvailableQuantity', () => {
  it('does not count purchases after the selected sale date', () => {
    const txs = [
      transaction({ dateIso: '2026-01-03', type: 'Alış', qtyNum: 5, createdAt: '2026-01-03T10:00:00Z' })
    ];

    expect(calculateAvailableQuantity(5, txs, 'Fon', 'TTE', '2026-01-02', null)).toBe(0);
  });

  it('reconstructs historical balance from later sales and permits editing that sale', () => {
    const sale = transaction({
      rowNum: 3,
      id: 'sale-1',
      dateIso: '2026-01-02',
      type: 'Satış',
      qtyNum: 5,
      createdAt: '2026-01-02T10:00:00Z'
    });

    expect(calculateAvailableQuantity(0, [sale], 'Fon', 'TTE', '2026-01-01', null)).toBe(5);
    expect(calculateAvailableQuantity(0, [sale], 'Fon', 'TTE', '2026-01-02', sale)).toBe(5);
  });
});

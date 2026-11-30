export const purchaseOrders = [
  {
    id: 'PO-1024', supplier: 'ABC Suppliers', location: 'Bengaluru, KA',
    deliveryDate: '2026-11-30', dock: 'Dock 04', lines: [
      { id: 'BOX-100', sku: 'BOX-100', name: 'Cardboard Boxes', description: 'Packaging material', expected: 100, unit: 'boxes' },
      { id: 'GSK-18', sku: 'GSK-18', name: 'Nitrile gasket', description: 'Sealing components', expected: 40, unit: 'units' }
    ]
  },
  {
    id: 'PO-1025', supplier: 'Mysuru Packworks', location: 'Mysuru, KA',
    deliveryDate: '2026-12-01', dock: 'Dock 02', lines: [
      { id: 'BX-420', sku: 'BX-420', name: 'Corrugated shipping box', description: 'Packaging material', expected: 240, unit: 'boxes' },
      { id: 'TAPE-48', sku: 'TAPE-48', name: 'Reinforced packing tape', description: 'Packaging material', expected: 60, unit: 'rolls' }
    ]
  },
  {
    id: 'PO-1026', supplier: 'Deccan Bearings', location: 'Hyderabad, TS',
    deliveryDate: '2026-12-02', dock: 'Dock 05', lines: [
      { id: 'BRG-6204', sku: 'BRG-6204', name: 'Sealed ball bearing', description: 'Machine components', expected: 60, unit: 'units' },
      { id: 'BRG-6205', sku: 'BRG-6205', name: 'Sealed ball bearing', description: 'Machine components', expected: 36, unit: 'units' }
    ]
  }
];

export function findPurchaseOrder(id) {
  return purchaseOrders.find((order) => order.id === id) ?? null;
}

export function findPurchaseOrderLine(orderId, lineId) {
  return findPurchaseOrder(orderId)?.lines.find((line) => line.id === lineId) ?? null;
}
